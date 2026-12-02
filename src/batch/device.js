'use strict';

// Un dispositivo: Brave (CDP) y Firefox (accesibilidad), en orden.

const { adbText, ensureForward, removeForward } = require('../core/adb');
const { state, releaseSlot } = require('../core/state');
const { broadcast, log } = require('../core/logger');
const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped } = require('../core/errors');
const { forcePortrait } = require('../core/orientation');
const { PORT_BASE, X_URL, normalizePace } = require('../core/config');
const {
  Cdp, ensureXPage, countPages, closeExtraTabsBrave, bringBraveFront
} = require('../brave/cdp');
const { runProfileLoop } = require('../brave/flow');
const { runProfileLoopFirefox } = require('../firefox/flow');
const { ffTabCount, ffCloseExtraTabs } = require('../firefox/accounts');
const { runFacebookLoop } = require('../facebook/flow');
const READY_JS = `(() => {
  const has = s => !!document.querySelector(s);
  return JSON.stringify({
    url: location.href,
    ready: document.readyState,
    articles: document.querySelectorAll('article').length,
    likes: document.querySelectorAll('[data-testid="like"]').length,
    unlikes: document.querySelectorAll('[data-testid="unlike"]').length,
    loginWall: has('[data-testid="loginButton"]'),
    title: document.title
  });
})()`;

const LIKE_JS = `(() => {
  const visible = el => {
    const r = el.getBoundingClientRect();
    return r.width > 0 && r.height > 0 && r.top > 120 && r.bottom < innerHeight - 60;
  };
  const btns = Array.from(document.querySelectorAll('[data-testid="like"]'));
  if (!btns.length) {
    return JSON.stringify({ ok: false, reason: 'sin_boton_like',
      articles: document.querySelectorAll('article').length });
  }
  const b = btns.find(visible) || btns[0];
  const art = b.closest('article');
  const text = art ? art.innerText.replace(/\\s+/g, ' ').slice(0, 130) : '';
  const before = b.getAttribute('aria-label') || '';
  const unlikesBefore = document.querySelectorAll('[data-testid="unlike"]').length;
  b.setAttribute('data-xprobe', '1');
  b.click();
  return JSON.stringify({ ok: true, before, text, unlikesBefore,
    likes: btns.length, articles: document.querySelectorAll('article').length });
})()`;

const VERIFY_JS = `(() => {
  const el = document.querySelector('[data-xprobe="1"]');
  return JSON.stringify({
    found: !!el,
    testid: el ? el.getAttribute('data-testid') : null,
    aria: el ? el.getAttribute('aria-label') : null,
    unlikes: document.querySelectorAll('[data-testid="unlike"]').length
  });
})()`;

// ------------------------------------------------- perfil + cambio de cuenta

async function doDevice(dev, action, slot, opts) {
  const id = dev.deviceId;
  const no = dev.no;
  const port = PORT_BASE + slot;
  const tag = '#' + no;
  let cdp = null;
  let forwardDone = false;
  let portraitGuard = null;

  const setState = (st, msg) => {
    state.current.set(id, { state: st, msg });
    broadcast({ type: 'device', deviceId: id, no, state: st, msg });
  };

  const resultState = res => {
    if (!res) return 'err';
    if (Number(res.fail) > 0) return 'err';
    if (Number(res.skipped) > 0) return 'skip';
    return 'ok';
  };
  const resultLevel = st => st === 'err' ? 'err' : (st === 'skip' ? 'warn' : 'ok');

  try {
    setState('run', 'Comprobando dispositivo…');
    const st = await adbText(['-s', id, 'get-state']);
    if (!/device/.test(st)) throw new Error('Dispositivo no disponible (' + st + ')');
    // Todos los equipos trabajan en vertical, también durante X.
    try { await forcePortrait(id); } catch (e) { /* seguir */ }
    portraitGuard = setInterval(() => { forcePortrait(id).catch(() => {}); }, 3000);

    // Arranque escalonado según la velocidad elegida.
    const pace = normalizePace(opts && opts.pace);
    await sleepStop(Math.floor(Math.random() * Math.max(1, pace.startJitter)));

    if (opts && (opts.platform === 'facebook' || action === 'fbloop')) {
      setState('run', 'Preparando Facebook.');
      const res = await runFacebookLoop(id, opts || {}, {
        deviceId: id,
        no,
        setState,
        stopped: () => state.stop,
        log: (level, msg) => log(level, msg, { deviceId: id, no, platform: 'facebook' })
      });
      const stRes = resultState(res);
      setState(stRes, res.summary);
      log(resultLevel(stRes), `${tag} ${res.summary}`, { deviceId: id, no });
      return res;
    }

    if (action === 'profileloop' && opts && opts.browser === 'firefox') {
      setState('run', 'Preparando Firefox…');
      const tabsBefore = await ffTabCount(id);
      log('info', `${tag} Pestañas Firefox antes: ${tabsBefore === null ? 'NO CONFIRMADO' : tabsBefore}`,
        { deviceId: id, no });

      let res;
      try {
        res = await runProfileLoopFirefox(id, opts || {}, {
          deviceId: id,
          no,
          setState,
          stopped: () => state.stop,
          log: (level, msg) => log(level, msg, { deviceId: id, no })
        });
      } finally {
        if (!state.stop) {
          setState('run', 'Cerrando pestañas sobrantes…');
          let tabRes = null;
          try {
            tabRes = await ffCloseExtraTabs(id, msg => setState('run', msg));
          } catch (e) {
            log('warn', `${tag} No pude cerrar pestañas Firefox: ${e.message}`, { deviceId: id, no });
          }
          const tabsAfter = await ffTabCount(id);
          log('info',
            `${tag} Pestañas Firefox antes: ${tabsBefore === null ? 'NO CONFIRMADO' : tabsBefore}, ` +
            `después: ${tabsAfter === null ? 'NO CONFIRMADO' : tabsAfter}` +
            (tabRes ? `, cerradas: ${tabRes.closed}` : ''),
            { deviceId: id, no });
        }
      }

      const stRes = resultState(res);
      setState(stRes, res.summary);
      log(resultLevel(stRes), `${tag} ${res.summary}`, { deviceId: id, no });
      return res;
    }

    if (action === 'open' || action === 'openlike' || action === 'profileloop') {
      setState('run', action === 'profileloop' ? 'Preparando Brave…' : 'Abriendo Brave en X…');
      await bringBraveFront(id);
    }

    setState('run', 'Creando puente DevTools…');
    await ensureForward(id, port);
    forwardDone = true;

    setState('run', 'Conectando con Brave…');
    const end = Date.now() + 25000;
    let lastErr = null;
    while (Date.now() < end) {
      throwIfStopped();
      try { cdp = new Cdp(port); await cdp.open(2500); lastErr = null; break; }
      catch (e) { lastErr = e; cdp = null; await sleep(700); }
    }
    if (!cdp) {
      // Brave a veces no expone DevTools al primer arranque: reiniciarlo.
      log('warn', `${tag} Brave no expuso DevTools; reiniciando Brave`, { deviceId: id, no });
      try { await adbText(['-s', id, 'shell', 'am', 'force-stop', 'com.brave.browser']); } catch (e) {}
      await sleep(1500);
      try { await bringBraveFront(id); } catch (e) {}
      await sleep(4500);
      try { await ensureForward(id, port); } catch (e) {}
      const end2 = Date.now() + 20000;
      while (Date.now() < end2) {
        throwIfStopped();
        try { cdp = new Cdp(port); await cdp.open(2500); lastErr = null; break; }
        catch (e) { lastErr = e; cdp = null; await sleep(700); }
      }
    }
    if (!cdp) throw new Error('Brave no expone DevTools' + (lastErr ? ' (' + lastErr.message + ')' : ''));

    setState('run', 'Buscando la pestaña de X…');
    let pg;
    try {
      pg = await ensureXPage(cdp, id);
    } catch (e) {
      if (!/TabModelList/i.test(e.message)) throw e;
      log('warn', `${tag} Brave sin TabModelList; reiniciando Brave`, { deviceId: id, no });
      try { await adbText(['-s', id, 'shell', 'am', 'force-stop', 'com.brave.browser']); } catch (x) {}
      await sleep(2000);
      try { await bringBraveFront(id); } catch (x) {}
      await sleep(4000);
      try { cdp.close(); } catch (x) {}
      cdp = new Cdp(port);
      await cdp.open(2500);
      pg = await ensureXPage(cdp, id);
    }
    const sid = pg.sessionId;
    if (pg.created) {
      log('info', `${tag} No había pestaña de X: creada por CDP (queda una al final del lote)`,
        { deviceId: id, no });
    }

    if (action === 'profileloop') {
      const tabsBefore = await countPages(cdp).catch(() => null);
      let res;
      let tabsAfter = null;
      let closedTabs = 0;

      try {
        res = await runProfileLoop(cdp, sid, opts || {}, {
          deviceId: id,
          no,
          setState,
          stopped: () => state.stop,
          log: (level, msg) => log(level, msg, { deviceId: id, no })
        });
      } finally {
        if (!state.stop) {
          setState('run', 'Cerrando pestañas sobrantes…');
          try {
            closedTabs = await closeExtraTabsBrave(cdp, pg.targetId);
            tabsAfter = await countPages(cdp).catch(() => null);
            log('info',
              `${tag} Pestañas Brave antes: ${tabsBefore ? tabsBefore.total : 'NO CONFIRMADO'} ` +
              `(x.com: ${tabsBefore ? tabsBefore.x : 'NO CONFIRMADO'}), ` +
              `después: ${tabsAfter ? tabsAfter.total : 'NO CONFIRMADO'} ` +
              `(x.com: ${tabsAfter ? tabsAfter.x : 'NO CONFIRMADO'}), cerradas: ${closedTabs}`,
              { deviceId: id, no });
          } catch (e) {
            log('warn', `${tag} No pude cerrar pestañas Brave: ${e.message}`, { deviceId: id, no });
          }
        }
      }

      if (res) {
        res.tabsBefore = tabsBefore ? tabsBefore.x : null;
        res.tabsAfter = tabsAfter ? tabsAfter.x : null;
        res.tabsClosed = closedTabs;
      }
      const stRes = resultState(res);
      setState(stRes, res.summary);
      log(resultLevel(stRes), `${tag} ${res.summary}`, { deviceId: id, no });
      return res;
    }

    if (action === 'open' || action === 'openlike') {
      const href = await cdp.evaluate(sid, 'location.href');
      if (!/x\.com\/home/.test(href)) {
        await cdp.send('Page.navigate', { url: X_URL }, sid);
      }
    }

    setState('run', 'Esperando a que cargue X…');
    let info = null;
    for (let i = 0; i < 50; i++) {
      try {
        info = JSON.parse(await cdp.evaluate(sid, READY_JS));
      } catch (e) { info = null; }
      if (info && info.ready === 'complete' && (info.articles > 0 || info.loginWall)) break;
      await sleep(600);
    }
    if (!info) throw new Error('No se pudo leer la página de X');

    if (info.loginWall) throw new Error('Brave no tiene sesión iniciada en X');

    if (action === 'open') {
      setState('ok', `${info.articles} publicaciones cargadas`);
      log('ok', `${tag} X abierto (${info.articles} publicaciones)`, { deviceId: id, no });
      return { ok: true, summary: `X abierto (${info.articles} publicaciones)` };
    }

    setState('run', 'Haciendo scroll…');
    const delta = 500 + Math.floor(Math.random() * 700);
    await cdp.evaluate(sid, `(() => { window.scrollBy(0, ${delta}); return true; })()`);
    await sleep(2200);

    setState('run', 'Buscando publicación…');
    let click = null;
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await cdp.evaluate(sid, LIKE_JS);
      click = JSON.parse(raw);
      if (click.ok) break;
      await cdp.evaluate(sid, '(() => { window.scrollBy(0, 700); return true; })()');
      await sleep(2000);
    }
    if (!click || !click.ok) throw new Error('No encontré el botón de Like');

    setState('run', 'Like pulsado, verificando…');
    await sleep(2600);
    const v = JSON.parse(await cdp.evaluate(sid, VERIFY_JS));
    const liked = (v.found && v.testid === 'unlike') || (v.unlikes > click.unlikesBefore);

    if (!liked) throw new Error('El Like no se registró (sigue en "like")');

    const detail = v.aria || click.before;
    setState('ok', detail || 'Like correcto');
    log('ok', `${tag} Like OK — ${detail}${click.text ? ' | ' + click.text : ''}`, { deviceId: id, no });
    return { ok: true, detail, text: click.text };
  } catch (e) {
    if (e && e.stopped) {
      setState('stop', 'Detenido por el usuario');
      log('warn', `${tag} Detenido por el usuario`, { deviceId: id, no });
      return { ok: false, stopped: true, okCount: 0, skipped: 0, fail: 0, summary: 'Detenido por el usuario' };
    }
    if (e && e.skip) {
      setState('skip', e.message);
      log('warn', `${tag} ${e.message}`, { deviceId: id, no });
      return { ok: true, okCount: 0, skipped: 1, fail: 0, error: e.message, kind: e.kind, summary: e.message };
    }
    setState('err', e.message);
    log('err', `${tag} ${e.message}`, { deviceId: id, no });
    return { ok: false, fail: 1, skipped: 0, okCount: 0, error: e.message, summary: e.message };
  } finally {
    try {
      if (portraitGuard) clearInterval(portraitGuard);
      try { await forcePortrait(id); } catch (e) {}
      if (cdp) cdp.close();
      if (forwardDone) await removeForward(id, port);
    } finally {
      releaseSlot(id);
    }
  }
}

// Une el resultado de Brave y Firefox en un solo resumen por dispositivo.
function combineDeviceResults(parts, expected) {
  if (parts.length === 1 && expected === 1) {
    const only = parts[0].r;
    return { ...only, accounts: (only && Array.isArray(only.accounts)) ? only.accounts : [] };
  }
  let okCount = 0, fail = 0, skipped = 0, ok = parts.length === expected, stopped = false;
  const labels = [];
  const accounts = [];
  for (const { browser, r } of parts) {
    const name = browser === 'firefox' ? 'Firefox' : (browser === 'facebook' ? 'Facebook' : 'Brave');
    for (const a of (r && Array.isArray(r.accounts) ? r.accounts : [])) {
      accounts.push({ browser: name, handle: a.handle, status: a.status });
    }
    if (r.stopped) {
      stopped = true;
      labels.push(`${name}: detenido`);
      continue;
    }
    const o = Number(r.okCount || 0), f = Number(r.fail || 0), s = Number(r.skipped || 0);
    okCount += o; fail += f; skipped += s;
    if (!r.ok || f > 0) ok = false;
    labels.push(`${name}: ${o} OK, ${s} omitidas, ${f} fallos` + (r.error ? ` (${r.error})` : ''));
  }
  if (parts.length < expected) {
    labels.push(`${expected - parts.length} navegador(es) sin ejecutar`);
    if (state.stop) stopped = true;
  }
  return {
    ok: stopped ? false : ok, stopped, okCount, fail, skipped, accounts,
    summary: (stopped ? 'Detenido · ' : '') + labels.join(' · ')
  };
}

module.exports = { doDevice, combineDeviceResults };



