'use strict';

// Flujo de Brave: cambio de cuenta, Like y verificacion por CDP.

const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped, skipError, stoppedError } = require('../core/errors');
const {
  normalizeMaxAccounts, normalizeOnlyAccounts, normalizePace, paceDelay,
  X_URL, ACCOUNTS_URL
} = require('../core/config');
const { classifySuspension } = require('../core/suspension');
const { detectSuspensionBrave, detectBraveBlock } = require('./accounts');
const HOME_STATE_JS = `(() => JSON.stringify({
  href: location.href,
  ready: document.readyState,
  arts: document.querySelectorAll('article').length,
  menu: !!document.querySelector('[data-testid="DashButton_ProfileIcon_Link"]')
}))()`;

const ACCOUNTS_STATE_JS = `(() => JSON.stringify({
  href: location.href,
  ready: document.readyState,
  avatars: [...document.querySelectorAll('[data-testid^="UserAvatar-Container-"]')]
    .map(e => e.getAttribute('data-testid').replace('UserAvatar-Container-', '')),
  switches: [...document.querySelectorAll('button[aria-label^="Switch to @"]')]
    .map(b => b.getAttribute('aria-label').replace('Switch to @', ''))
}))()`;

const PROFILE_STATE_JS = `(() => JSON.stringify({
  href: location.href,
  ready: document.readyState,
  arts: document.querySelectorAll('article').length
}))()`;

// ------------------------------------------------ suspensión / rate limit
// Se busca el texto visible (Brave: body.innerText; Firefox: uiautomator).
// No se usa el estado del Like: "ya tenía Like" nunca debe confundirse con
// una cuenta suspendida.

const LIKE_LAST_JS = `(() => {
  const arts = [...document.querySelectorAll('article')];
  const pinned = a => {
    const s = a.querySelector('[data-testid="socialContext"]');
    return !!(s && /pinned|fijado/i.test(s.innerText));
  };
  const a = arts.find(x => !pinned(x));
  if (!a) return JSON.stringify({ ok: false, reason: 'sin_publicacion', total: arts.length });
  const text = a.innerText.replace(/\\s+/g, ' ').slice(0, 160);
  const time = (a.querySelector('time') || {}).dateTime || null;
  const u = a.querySelector('[data-testid="unlike"]');
  if (u) return JSON.stringify({ ok: true, already: true, aria: u.getAttribute('aria-label'), text, time });
  const l = a.querySelector('[data-testid="like"]');
  if (!l) return JSON.stringify({ ok: false, reason: 'sin_boton_like', text, time });
  const before = l.getAttribute('aria-label') || '';
  l.setAttribute('data-xprobe', '1');
  l.click();
  return JSON.stringify({ ok: true, already: false, before, text, time });
})()`;

async function runProfileLoop(cdp, sid, opts, ctx) {
  const profile = (opts && opts.profile) || '';
  // El perfil solo se usa si NO hay URLs de publicaciones (Like a la ultima
  // publicacion de esa cuenta). Con URLs se puede operar cualquier cuenta.
  const returnToStart = !opts || opts.returnToStart !== false;
  const maxAccounts = normalizeMaxAccounts(opts && opts.maxAccounts);
  const onlyAccounts = normalizeOnlyAccounts(opts && opts.onlyAccounts);
  const navMode = opts && opts.navMode === 'xsearch' ? 'xsearch' : 'direct';
  const postUrl = (opts && opts.postUrl) || '';
  // Una o varias publicaciones: se recorren en la misma sesión de cuenta.
  const posts = [...new Set((Array.isArray(opts && opts.posts) ? opts.posts : [])
    .map(u => String(u || '').trim()).filter(Boolean))];
  if (!posts.length && postUrl) posts.push(postUrl);
  const profileUrl = 'https://x.com/' + profile;

  const state = msg => ctx.setState('run', msg);
  const note = (level, msg) => ctx.log(level, msg);
  const pace = normalizePace(opts && opts.pace);

  const evalJson = async expr => {
    const v = await cdp.evaluate(sid, expr);
    return typeof v === 'string' ? JSON.parse(v) : v;
  };

  const poll = async (expr, ok, timeout, interval = 700) => {
    const end = Date.now() + timeout;
    let last = null;
    while (Date.now() < end) {
      if (ctx.stopped && ctx.stopped()) throw stoppedError();
      try { last = await evalJson(expr); } catch (e) { last = null; }
      if (last && ok(last)) return last;
      await sleep(interval);
    }
    return null;
  };

  const navigate = async (url, timeout = 60000) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        await cdp.send('Page.navigate', { url }, sid, timeout);
        return;
      } catch (e) {
        if (e && e.stopped) throw e;
        if (attempt === 3) throw e;
        await sleep(2000);
      }
    }
  };

  const gotoHome = async () => {
    const ideal = s => /x\.com\/home/.test(s.href) && s.ready === 'complete' && s.menu && s.arts > 0;
    const usable = s => /x\.com\/home/.test(s.href) && s.ready === 'complete' && s.menu;
    let st = await poll(HOME_STATE_JS, ideal, 2500);
    if (st) return st;
    // El feed puede tardar o venir vacío. Si el home cargó y hay menú de
    // cuenta, se sigue: la publicación se abre igual y no se pierden cuentas.
    st = await poll(HOME_STATE_JS, usable, 12000);
    if (st) return st;
    await navigate(X_URL);
    st = await poll(HOME_STATE_JS, ideal, 30000);
    if (st) return st;
    st = await poll(HOME_STATE_JS, usable, 15000);
    if (st) return st;
    const block = await detectBraveBlock(cdp, sid).catch(() => null);
    if (block) throw skipError(block.kind);
    throw new Error('El feed de X no cargó');
  };

  const readCurrentOnce = async () => {
    const opened = await cdp.evaluate(sid, `(() => {
      const b = document.querySelector('[data-testid="DashButton_ProfileIcon_Link"]');
      if (!b) return false;
      b.click();
      return true;
    })()`);
    if (!opened) {
      const b = await detectBraveBlock(cdp, sid);
      if (b) throw skipError(b.kind);
      throw new Error('No encontré el menú de cuenta');
    }
    let st = null;
    for (let i = 0; i < 10; i++) {
      await sleep(400);
      st = await evalJson(`(() => {
        const d = document.querySelector('[role="dialog"]');
        const acc = d ? d.querySelector('[aria-label="Account"]') : null;
        const av = acc ? acc.querySelector('[data-testid^="UserAvatar-Container-"]') : null;
        return JSON.stringify({
          handle: av ? av.getAttribute('data-testid').replace('UserAvatar-Container-', '') : null,
          text: acc ? (acc.innerText || '').replace(/\\s+/g, ' ').trim() : null
        });
      })()`);
      if (st.handle && st.handle !== 'unknown') break;
    }
    try {
      await cdp.evaluate(sid, `(() => {
        const b = document.querySelector('[data-testid="DashButton_ProfileIcon_Link"]');
        if (b) b.click();
        return true;
      })()`);
    } catch (e) { /* ignorar */ }
    await sleep(500);
    if (!st.handle || st.handle === 'unknown') {
      const b = await detectBraveBlock(cdp, sid);
      if (b) throw skipError(b.kind);
      throw new Error('No pude leer la cuenta actual');
    }
    return st;
  };

  // El menú de cuenta puede tardar o cerrarse solo: se reintenta una vez.
  const readCurrent = async () => {
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        return await readCurrentOnce();
      } catch (e) {
        if (e && e.skip) throw e;
        if (attempt === 2) throw e;
        await sleep(1200);
      }
    }
  };

  const gotoAccounts = async () => {
    let st = null;
    for (let attempt = 1; attempt <= 3 && !st; attempt++) {
      await navigate(ACCOUNTS_URL);
      st = await poll(ACCOUNTS_STATE_JS, s =>
        /\/account\/switch/.test(s.href) && s.ready === 'complete' &&
        s.avatars.length >= 1, 45000);
      if (!st && attempt < 2) await sleep(2500);
    }
    if (!st) {
      const b = await detectBraveBlock(cdp, sid);
      if (b) throw skipError(b.kind);
      throw new Error('No cargó la lista de cuentas de X');
    }
    const handles = [];
    for (const h of st.avatars) {
      if (h && h !== 'unknown' && !handles.includes(h)) handles.push(h);
    }
    if (!handles.length) throw new Error('Brave no tiene cuentas de X');
    return { current: handles[0], handles, switches: st.switches };
  };

  const switchTo = async handle => {
    const r = await cdp.evaluate(sid, `(() => {
      const b = [...document.querySelectorAll('button[aria-label^="Switch to @"]')]
        .find(x => x.getAttribute('aria-label') === 'Switch to @${handle}');
      if (!b) return 'NO_BUTTON';
      b.click();
      return 'ok';
    })()`);
    if (r !== 'ok') {
      // Variante de X sin botones "Switch to @": la fila es un div. Un clic
      // en el texto @handle dispara el cambio igualmente.
      const ok2 = await cdp.evaluate(sid, `(() => {
        const leaf = [...document.querySelectorAll('*')].find(e =>
          e.children.length === 0 && e.textContent.trim() === '@${handle}');
        if (!leaf) return false;
        leaf.click();
        return true;
      })()`);
      if (!ok2) throw new Error('No encontré @' + handle + ' en la lista');
    }
    const st = await poll(HOME_STATE_JS,
      s => /x\.com\/home/.test(s.href) && s.ready === 'complete' && s.menu, 30000);
    if (!st) throw new Error('No volvió al feed tras cambiar a @' + handle);
  };

  // navMode=xsearch: usa el buscador de X dentro de la pestaña actual y
  // pulsa el resultado cuyo href es exactamente /<handle>. Si no aparece,
  // aborta y lo reporta (no navega a ciegas).
  const gotoProfileBySearch = async () => {
    await gotoHome();
    const susHome = await detectSuspensionBrave(cdp, sid);
    if (susHome) throw skipError(susHome.kind);
    const set = await cdp.evaluate(sid, `(() => {
      const inp = document.querySelector('[data-testid="SearchBox_Search_Input"]');
      if (!inp) return 'NO_INPUT';
      inp.focus();
      const proto = window.HTMLInputElement && HTMLInputElement.prototype;
      const desc = proto && Object.getOwnPropertyDescriptor(proto, 'value');
      if (desc && desc.set) desc.set.call(inp, ${JSON.stringify(profile)});
      else inp.value = ${JSON.stringify(profile)};
      inp.dispatchEvent(new Event('input', { bubbles: true }));
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      return 'ok';
    })()`);
    if (set !== 'ok') throw new Error('No encontré el buscador de X');

    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyDown', key: 'Enter', code: 'Enter',
      windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
    }, sid);
    await cdp.send('Input.dispatchKeyEvent', {
      type: 'keyUp', key: 'Enter', code: 'Enter',
      windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13
    }, sid);

    let clicked = false;
    for (let i = 0; i < 25 && !clicked; i++) {
      await sleep(700);
      clicked = await cdp.evaluate(sid, `(() => {
        const main = document.querySelector('main') || document;
        const links = [...main.querySelectorAll('a[href="/${profile}"]')];
        if (!links.length) return false;
        links[0].click();
        return true;
      })()`);
    }
    if (!clicked) throw new Error('Sin resultado exacto para @' + profile + ' en el buscador de X');

    const st = await poll(PROFILE_STATE_JS,
      s => new RegExp('x\\.com/' + profile + '(?:[/?#]|$)', 'i').test(s.href) &&
        s.ready === 'complete', 25000);
    if (!st) throw new Error('El perfil @' + profile + ' no abrió desde el buscador');
    return st;
  };

  const gotoProfile = async () => {
    if (navMode === 'xsearch') return gotoProfileBySearch();
    await navigate(profileUrl);

    let st = null;
    for (let i = 0; i < 36; i++) {
      const cur = await evalJson(PROFILE_STATE_JS).catch(() => null);
      if (cur && cur.ready === 'complete' && cur.arts >= 2) { st = cur; break; }
      // Si el perfil no carga porque la cuenta está suspendida, se omite aquí.
      const sus = await detectSuspensionBrave(cdp, sid);
      if (sus) throw skipError(sus.kind);
      await sleep(700);
    }
    for (let i = 0; i < 8 && !st; i++) {
      try { await cdp.evaluate(sid, '(() => { window.scrollBy(0, 700); return true; })()'); } catch (e) {}
      await sleep(900);
      const cur = await evalJson(PROFILE_STATE_JS).catch(() => null);
      if (cur && cur.arts >= 2) { st = cur; break; }
      const sus = await detectSuspensionBrave(cdp, sid);
      if (sus) throw skipError(sus.kind);
    }
    if (!st) {
      const sus = await detectSuspensionBrave(cdp, sid);
      if (sus) throw skipError(sus.kind);
      throw new Error('El perfil @' + profile + ' no mostró publicaciones');
    }
    return st;
  };

  const verifyLike = async time => {
    const expr = `(() => {
      const arts = [...document.querySelectorAll('article')];
      const a = arts.find(x => ((x.querySelector('time') || {}).dateTime || null) === ${JSON.stringify(time)});
      const toast = document.querySelector('[data-testid="toast"]');
      const toastText = toast ? toast.innerText.slice(0, 300) : null;
      if (!a) return JSON.stringify({ found: false, toast: toastText });
      const u = a.querySelector('[data-testid="unlike"]');
      const l = a.querySelector('[data-testid="like"]');
      return JSON.stringify({
        found: true,
        liked: !!u,
        aria: (u || l) ? (u || l).getAttribute('aria-label') : null,
        toast: toastText
      });
    })()`;
    const end = Date.now() + 8000;
    let last = null;
    while (Date.now() < end) {
      last = await evalJson(expr);
      if (last && last.found && last.liked) return last;
      // Aviso de X (suspensión o límite): se devuelve en cuanto aparece,
      // porque desaparece a los pocos segundos.
      if (last && last.toast) return last;
      await sleep(600);
    }
    return last;
  };

  // 1) lista de cuentas y cuenta inicial
  state('Leyendo las cuentas de Brave…');
  const list = await gotoAccounts();
  note('info', `Cuentas en Brave: ${list.handles.map(h => '@' + h).join(', ')}`);

  try {
    await gotoHome();
  } catch (e) {
    const block = await detectBraveBlock(cdp, sid).catch(() => null);
    const sus = block ? null : await detectSuspensionBrave(cdp, sid).catch(() => null);
    const kind = block ? block.kind : (sus ? sus.kind : null);
    if (kind) {
      const msg = skipError(kind).message;
      return {
        ok: true, okCount: 0, skipped: 1, fail: 0,
        summary: `0 OK, 1 omitidas, 0 fallos de ${list.handles.length} - ${msg}`
      };
    }
    note('warn', `No cargó el feed de X (${e.message}); se intenta continuar con la cuenta actual`);
  }
  let first = null;
  try {
    first = await readCurrent();
  } catch (e) {
    if (e && e.skip) throw e;
    // El menú de cuenta puede no abrirse en algunas versiones de X. El
    // selector de cuentas ya se leyó y su primera entrada es la actual.
    const fallback = list.current || list.handles[0];
    note('warn', `No pude leer la cuenta actual (${e.message}); uso @${fallback}`);
    first = { handle: fallback };
  }
  const start = first.handle;
  let order;
  if (onlyAccounts.length) {
    const missing = onlyAccounts.filter(h => !list.handles.includes(h));
    for (const h of missing) note('warn', `@${h}: no está en la lista de Brave; se omite`);
    order = onlyAccounts.filter(h => list.handles.includes(h));
    if (!order.length) throw new Error('Ninguna de las cuentas indicadas está en Brave');
    note('info', `Solo cuentas indicadas: ${order.map(h => '@' + h).join(', ')}`);
  } else {
    const limit = maxAccounts > 0 ? maxAccounts : list.handles.length;
    // Orden aleatorio (la cuenta inicial se mantiene primera para volver).
    const rest = list.handles.filter(h => h !== start);
    for (let i = rest.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [rest[i], rest[j]] = [rest[j], rest[i]];
    }
    order = [start, ...rest].slice(0, limit);
  }
  note('info', `Cuenta inicial @${start}. Orden: ${order.map(h => '@' + h).join(' → ')}`);
  if (!onlyAccounts.length && maxAccounts > 0 && order.length < maxAccounts) {
    note('info', `Solo hay ${order.length} cuenta(s); maxAccounts=${maxAccounts}. Se procesan todas, no es un fallo.`);
  }
  if (navMode === 'xsearch') note('info', 'navMode=xsearch: se usará el buscador de X en la pestaña actual');

  let ok = 0;
  let skipped = 0;
  const problems = [];
  const skips = [];

  for (let i = 0; i < order.length; i++) {
    if (ctx.stopped && ctx.stopped()) {
      note('warn', 'Detenido por el usuario');
      break;
    }
    const handle = order[i];
    const prefix = `Cuenta ${i + 1}/${order.length} @${handle}`;
    try {
      if (i > 0 || handle !== start) {
        state(`${prefix}: cambiando de cuenta…`);
        await gotoAccounts();
        await switchTo(handle);
        let cur;
        try {
          cur = await readCurrent();
        } catch (e) {
          if (e && e.skip) throw e;
          // Verificar por el selector de cuentas; si tampoco responde, el
          // cambio ya volvió al home y no se bloquea la cuenta por el menú.
          try {
            await sleep(1500);
            const l2 = await gotoAccounts();
            cur = { handle: l2.current };
          } catch (e2) {
            if (e2 && e2.skip) throw e2;
            note('warn', `No pude verificar @${handle} por menú (${e.message}); sigo con el cambio aplicado`);
            cur = { handle };
          }
        }
        if (cur.handle !== handle) throw new Error(`El cambio no se aplicó (actual @${cur.handle})`);
        note('info', `${prefix}: cambio verificado`);
      } else {
        let cur;
        try { cur = await readCurrent(); }
        catch (e) {
          if (e && e.skip) throw e;
          cur = { handle };
        }
        if (cur.handle !== handle) throw new Error(`La cuenta actual es @${cur.handle}, no @${handle}`);
      }

      // El aviso de suspensión de X vive en el home de la cuenta
      // ("Your account is suspended"), no en el perfil que se visita.
      const susHome = await detectSuspensionBrave(cdp, sid);
      if (susHome) throw skipError(susHome.kind);

      let detail = '';
      if (posts.length) {
        const failedPosts = [];
        for (let pi = 0; pi < posts.length; pi++) {
          const target = posts[pi];
          const ptag = posts.length > 1 ? ` [${pi + 1}/${posts.length}]` : '';
          try {
            // Cada cuenta recorre todas las publicaciones seguidas, sin
            // volver a cambiar de cuenta: todas avanzan en la misma pasada.
            state(`${prefix}: abriendo la publicación${ptag}.`);
            await navigate(target);
            const st = await poll(PROFILE_STATE_JS,
              s => /\/status\/\d+/.test(s.href) && s.ready === 'complete' && s.arts >= 1, 30000);
            if (!st) throw new Error('No se abrió la publicación');

            // Mejora 3: suspensión antes de tocar el Like.
            const sus = await detectSuspensionBrave(cdp, sid);
            if (sus) throw skipError(sus.kind);

            state(`${prefix}: Like a la publicación${ptag}.`);
            throwIfStopped();
            const like = await evalJson(LIKE_LAST_JS);
            if (!like.ok) {
              throw new Error(like.reason === 'sin_publicacion'
                ? 'No hay publicación en la página'
                : 'No encontré el botón de Like');
            }

            detail = like.aria || like.before || '';
            if (like.already) {
              note('ok', `${prefix}${ptag}: ya tenía Like (${detail})`);
            } else {
              await sleep(2500);
              const v = await verifyLike(like.time);
              if (!v || !v.found || !v.liked) {
                const susToast = v && v.toast ? classifySuspension(v.toast) : null;
                if (susToast) throw skipError(susToast.kind);
                let sus2 = null;
                try { sus2 = await detectSuspensionBrave(cdp, sid); } catch (x) { /* seguimos */ }
                if (sus2) throw skipError(sus2.kind);
                throw new Error('El Like no se registró');
              }
              detail = v.aria || detail;
              note('ok', `${prefix}${ptag}: Like OK - ${detail}`);
            }
          } catch (e) {
            // Suspensión o parada: corta la cuenta. Un fallo suelto de una
            // publicación no impide dar Like en las demás.
            if (e && (e.stopped || e.skip)) throw e;
            failedPosts.push(`post ${pi + 1}/${posts.length}: ${e.message}`);
            note('err', `${prefix}${ptag}: ${e.message}`);
          }
        }
        if (failedPosts.length) throw new Error('Like incompleto: ' + failedPosts.join('; '));
      } else {
        if (!profile) throw new Error('Sin URL de publicacion y sin perfil (@usuario): nada que abrir');
        state(`${prefix}: abriendo @${profile}.`);
        await gotoProfile();

        // Mejora 3: suspensión justo después de abrir el perfil y ANTES del Like.
        const sus = await detectSuspensionBrave(cdp, sid);
        if (sus) throw skipError(sus.kind);

        state(`${prefix}: Like a la última publicación.`);
        throwIfStopped();
        const like = await evalJson(LIKE_LAST_JS);
        if (!like.ok) {
          throw new Error(like.reason === 'sin_publicacion'
            ? 'No hay publicación no fijada'
            : 'No encontré el botón de Like');
        }

        detail = like.aria || like.before || '';
        if (like.already) {
          note('ok', `${prefix}: ya tenía Like (${detail})`);
        } else {
          await sleep(2500);
          const v = await verifyLike(like.time);
          if (!v || !v.found || !v.liked) {
            const susToast = v && v.toast ? classifySuspension(v.toast) : null;
            if (susToast) throw skipError(susToast.kind);
            let sus2 = null;
            try { sus2 = await detectSuspensionBrave(cdp, sid); } catch (x) { /* seguimos */ }
            if (sus2) throw skipError(sus2.kind);
            throw new Error('El Like no se registró');
          }
          detail = v.aria || detail;
          note('ok', `${prefix}: Like OK - ${detail}`);
        }
      }

      await sleepStop(600 + Math.floor(Math.random() * 700));
      state(`${prefix}: Like registrado.`);
      ok++;
    } catch (e) {
      if (e && e.stopped) {
        note('warn', 'Detenido por el usuario');
        break;
      }
      if (e && e.skip) {
        skipped++;
        skips.push(`@${handle}: ${e.message}`);
        note('warn', `@${handle}: ${e.message}`);
        // Sin Like ni navegación extra: se pasa de inmediato a la siguiente.
      } else {
        // Si el fallo ocurrió antes del chequeo explícito (cambio de cuenta,
        // perfil sin publicaciones...), se comprueba una vez más si la causa
        // es suspensión/rate limit. Si lo es, cuenta como omitida, no fallo.
        let sus = null;
        try { sus = await detectSuspensionBrave(cdp, sid); } catch (x) {}
        if (sus) {
          const skipMsg = skipError(sus.kind).message;
          skipped++;
          skips.push(`@${handle}: ${skipMsg}`);
          note('warn', `@${handle}: ${skipMsg}`);
        } else {
          let block = null;
          try { block = await detectBraveBlock(cdp, sid); } catch (x) {}
          if (block) {
            const skipMsg = skipError(block.kind).message;
            skipped++;
            skips.push(`@${handle}: ${skipMsg}`);
            note('warn', `@${handle}: ${skipMsg}`);
          } else {
            problems.push(`@${handle}: ${e.message}`);
            note('err', `${prefix}: ${e.message}`);
            try { await gotoHome(); } catch (x) { /* el siguiente paso lo reportará */ }
          }
        }
      }
      // Pausa humana entre cuentas (reduce el riesgo de baneo).
      if (i < order.length - 1 && !(ctx.stopped && ctx.stopped())) {
        await sleepStop(paceDelay(pace, 'accountMin', 'accountMax'));
      }
    }
  }

  if (returnToStart && start && order[order.length - 1] !== start &&
      !(ctx.stopped && ctx.stopped())) {
    try {
      state(`Volviendo a la cuenta inicial @${start}…`);
      await gotoAccounts();
      await switchTo(start);
      const cur = await readCurrent();
      if (cur.handle !== start) throw new Error(`La cuenta actual es @${cur.handle}`);
      note('info', `Vuelta a @${start} verificada`);
    } catch (e) {
      note('warn', `No se pudo volver a @${start}: ${e.message}`);
    }
  }

  const detail = [
    skips.length ? 'omitidas: ' + skips.join(' | ') : '',
    problems.length ? 'fallos: ' + problems.join(' | ') : ''
  ].filter(Boolean).join(' | ');
  const summary = `${ok} OK, ${skipped} omitidas, ${problems.length} fallos de ${order.length}` +
    (posts.length > 1 ? ` (${posts.length} publicaciones por cuenta)` : '') +
    (detail ? ' — ' + detail : '');
  // Cuentas REALES de esta corrida (las que el navegador tenia abiertas).
  // No salen de la configuracion: si banean una cuenta y entra otra, aqui
  // aparecera la nueva.
  const accounts = order.map(h => {
    const failed = problems.some(p => p.startsWith('@' + h + ':'));
    const wasSkipped = skips.some(s => s.startsWith('@' + h + ':'));
    return { handle: h, status: failed ? 'fail' : (wasSkipped ? 'skip' : 'ok') };
  });
  return { ok: problems.length === 0, okCount: ok, skipped, fail: problems.length, summary, accounts };
}

// ------------------------------------------------- Firefox (accesibilidad + taps)
// Firefox no habla CDP en Android. Se usa el arbol de accesibilidad de uiautomator
// y taps por bounds. Es mas lento que Brave pero no necesita instalar nada.

module.exports = { runProfileLoop };


