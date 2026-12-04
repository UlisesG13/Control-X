'use strict';

// Facebook: recorrido de cuentas con una sola reacción por corrida.

const ui = require('./ui');
const accounts = require('./accounts');
const post = require('./post');
const { resolveFacebookUrl } = require('./url');
const { adbText } = require('../core/adb');
const { sleep } = require('../core/util');
const { state } = require('../core/state');
const { sleepStop, throwIfStopped } = require('../core/errors');
const { normalizeMaxAccounts, normalizePace, paceDelay } = require('../core/config');

async function batteryLevel(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'battery']);
    const m = /level:\s*(\d+)/.exec(out);
    return m ? Number(m[1]) : null;
  } catch (e) { return null; }
}

function hardBlock(kind) {
  return ['checkpoint', 'suspended', 'blocked', 'session'].includes(kind);
}

async function runFacebookLoop(deviceId, opts, ctx) {
  const o = opts || {};
  const postUrl = String(o.postUrl || '').trim();
  const reactionList = (Array.isArray(o.reactions) && o.reactions.length)
    ? o.reactions.map(r => post.normalizeReaction(r))
    : [post.normalizeReaction(o.reaction)];
  const maxAccounts = normalizeMaxAccounts(o.maxAccounts);
  const only = (Array.isArray(o.onlyAccounts) ? o.onlyAccounts : [])
    .map(x => String(x || '').trim()).filter(Boolean);
  const returnToStart = o.returnToStart !== false;
  const pace = normalizePace(o.pace);

  const setState = (st, msg) => { try { ctx.setState(st, msg); } catch (e) {} };
  const log = (level, msg) => { try { ctx.log(level, msg); } catch (e) {} };
  const stopped = () => { try { return !!ctx.stopped(); } catch (e) { return false; } };

  if (!postUrl) throw new Error('Falta la URL de Facebook');

  setState('run', 'Comprobando dispositivo.');
  const st = await adbText(['-s', deviceId, 'get-state']);
  if (!/device/.test(st)) throw new Error('Dispositivo no disponible (' + st + ')');

  if (!(await ui.isInstalled(deviceId))) throw new Error('Facebook no está instalado');
  const version = await ui.appVersion(deviceId);

  const resolved = await resolveFacebookUrl(postUrl);
  // La app de Facebook ignora story.php y cae al feed; el enlace share si
  // abre la publicacion. Se abre con el original y se ancla con autor/texto.
  // La app respeta mejor el enlace original (m.facebook, fb.watch, share).
  // story.php y la URL canonica a veces caen al feed; el resolver se usa
  // solo para autor/texto.
  const openUrl = postUrl || resolved.url;
  const expectedAuthor = String(o.author || resolved.author || '').trim();
  const expectedText = String(o.text || resolved.text || '').trim();

  const battery = await batteryLevel(deviceId);
  if (battery != null && battery <= 5) {
    log('warn', `#${ctx.no || ''} Batería al ${battery}%: conecta el móvil antes de un lote largo`.trim());
  }

  await ui.wake(deviceId);
  const rot = await ui.lockPortrait(deviceId);
  if (rot % 2 === 1) log('warn', 'La app sigue en horizontal; se intentará igual');

  // Guardián: la app puede reactivar la auto-rotación; se refuerza vertical.
  const portraitGuard = setInterval(() => { ui.forcePortrait(deviceId).catch(() => {}); }, 4000);
  try {
  setState('run', 'Leyendo cuentas de Facebook.');
  await ui.resetToFeed(deviceId);

  let listed = null;
  let lastErr = null;
  for (let attempt = 0; attempt < 2 && !listed; attempt++) {
    try {
      listed = await accounts.listAccounts(deviceId);
    } catch (e) {
      lastErr = e;
      if (attempt === 0) {
        await ui.resetToFeed(deviceId);
        await sleep(4500);
      }
    }
  }
  if (!listed) throw new Error('No se pudieron leer las cuentas: ' + (lastErr ? lastErr.message : 'error'));

  const allNames = listed.accounts || [];
  if (!allNames.length) throw new Error('No hay cuentas de Facebook en el selector');
  log('info', `Cuentas en Facebook: ${allNames.join(', ')}`);
  log('info', `Facebook ${version || '(versión no confirmada)'}`);
  log('info', `Publicación: ${openUrl}`);
  if (expectedAuthor) log('info', `Autor: ${expectedAuthor}`);

  const matches = name => !only.length ||
    only.some(x => accounts.plain(x) === accounts.plain(name));
  let names = allNames.filter(matches);
  if (!names.length) throw new Error('Ninguna cuenta coincide con la selección');

  const initialAccount = listed.current || names[0];
  const startAccount = names.some(n => accounts.plain(n) === accounts.plain(initialAccount))
    ? initialAccount
    : names[0];

  let order = [startAccount, ...names.filter(n => accounts.plain(n) !== accounts.plain(startAccount))];
  if (maxAccounts > 0) order = order.slice(0, maxAccounts);

  log('info', `Cuenta inicial ${initialAccount}. Orden: ${order.join(', ')}`);
  log('info', `Reacciones: ${reactionList.join(', ')}`);

  let ok = 0;
  let already = 0;
  let skipped = 0;
  let fail = 0;
  let consecutiveBlocks = 0;
  let stoppedFlag = false;
  const results = [];

  for (let i = 0; i < order.length; i++) {
    // La pausa se aplica entre cuentas: termina la cuenta actual y espera.
    while (state.paused && !state.stop) await sleep(400);
    if (state.stop || stopped()) { stoppedFlag = true; break; }
    throwIfStopped();
    if (maxAccounts > 0 && i >= maxAccounts) break;

    const name = order[i];
    const reaction = reactionList[i % reactionList.length];
    const where = `Cuenta ${i + 1}/${order.length} ${name}`;
    setState('run', `${where}: cambiando de cuenta.`);

    let sw;
    try {
      sw = await accounts.switchTo(deviceId, name);
    } catch (e) {
      sw = { ok: false, error: e.message };
    }

    // Descubrimiento de paginas: el selector que se abrio para cambiar de
    // cuenta trae el perfil actual y sus paginas. Se agregan a la cola para
    // dar Like tambien desde cada pagina (hasta agotarlas).
    if (sw && Array.isArray(sw.names) && sw.names.length && order.length < 200) {
      for (const n of sw.names) {
        if (!matches(n)) continue;
        if (order.some(x => accounts.plain(x) === accounts.plain(n))) continue;
        order.push(n);
      }
    }

    if (!sw.ok) {
      const xml = await ui.dump(deviceId, 'switch-fail');
      const block = sw.block
        ? { kind: sw.block, text: sw.error || 'sesión caducada' }
        : ui.detectBlock(xml);
      const detail = block
        ? (block.kind === 'session' ? 'sesión caducada, se omite' : block.text)
        : (sw.error || 'No se pudo cambiar de cuenta');
      skipped++;
      results.push({ name, status: 'skip', detail, block: block ? block.kind : 'account' });
      log('warn', `${where}: ${detail}`);

      if (sw.loggedOut || (block && block.kind === 'session')) {
        let backTo = '';
        const recovered = await accounts.pickFromChooser(deviceId, initialAccount).catch(() => false);
        if (recovered) {
          backTo = initialAccount;
        } else {
          // La cuenta inicial tambien puede pedir contraseña: se prueba el
          // selector completo y se sigue con la primera que abra sin pedirla.
          const any = await accounts.recoverAny(deviceId, name).catch(() => '');
          if (any) backTo = any;
        }
        if (!backTo) {
          stoppedFlag = true;
          log('err', 'No se pudo recuperar una cuenta valida; se detiene el equipo');
          break;
        }
        log('warn', `Sesión de ${name} caducada; vuelto a ${backTo}`);
        consecutiveBlocks = 0;
        await ui.resetToFeed(deviceId);
        continue;
      }

      if (block && hardBlock(block.kind)) {
        consecutiveBlocks++;
        if (consecutiveBlocks >= 2) {
          stoppedFlag = true;
          log('warn', 'Dos bloqueos consecutivos: se detiene este equipo');
          break;
        }
      } else {
        consecutiveBlocks = 0;
      }
      await ui.resetToFeed(deviceId);
      continue;
    }

    consecutiveBlocks = 0;
    setState('run', `${where}: abriendo publicación.`);
    // Volver al feed solo si la app no esta al frente. Relanzarla siempre
    // costaba 4-8 s por cuenta; con la app ya abierta no aporta nada y el
    // enlace se abre igual con un intent.
    try {
      const fg0 = await ui.foreground(deviceId);
      if (!/com\.facebook\.katana/.test(fg0.pkg || '')) {
        await ui.resetToFeed(deviceId);
        await sleep(1200);
      } else {
        await sleep(300);
      }
    } catch (e) { /* se intenta igual */ }

    let res;
    const postList = (Array.isArray(o.posts) && o.posts.length)
      ? o.posts
      : [{ url: openUrl, author: expectedAuthor, text: expectedText }];
    if (postList.length) {
      // Una sola sesion de cuenta para TODAS las publicaciones del lote.
      let okPosts = 0;
      let skipPosts = 0;
      let failPosts = 0;
      let hardBlock = null;
      for (let pi = 0; pi < postList.length; pi++) {
        const item = postList[pi];
        const tag = `[${pi + 1}/${postList.length}]`;
        let r;
        try {
          r = await post.applyReaction(deviceId, item.url, reaction,
            item.author || expectedAuthor, item.text || expectedText);
        } catch (e) {
          r = { status: 'fail', detail: e.message };
        }
        if (r.status === 'ok' || r.status === 'already') {
          okPosts++;
          log('ok', `${where} ${tag}: ${r.detail}`);
        } else if (r.status === 'skip') {
          skipPosts++;
          if (r.block && hardBlock == null) hardBlock = r.block;
          log('warn', `${where} ${tag}: ${r.detail}`);
          if (r.block && hardBlock) break;
        } else {
          failPosts++;
          log('warn', `${where} ${tag}: ${r.detail || 'sin confirmar'}`);
        }
        // No se relanza la app entre publicaciones: la siguiente se abre con
        // un intent de URL (launchUrl), que funciona desde cualquier pantalla.
        // Antes se hacia force-stop + relanzar por cada post (~6-8 s cada uno).
        await sleep(600);
      }
      res = {
        status: okPosts === postList.length ? 'ok' : (okPosts > 0 ? 'partial' : (hardBlock ? 'skip' : 'fail')),
        detail: `${okPosts}/${postList.length} publicaciones`,
        block: hardBlock || undefined,
        author: '',
        reaction
      };
    } else {
      try {
        res = await post.applyReaction(deviceId, openUrl, reaction, expectedAuthor, expectedText);
      } catch (e) {
        res = { status: 'fail', detail: e.message, author: '', reaction };
      }
    }

    if (res.status === 'ok') {
      ok++;
      results.push({ name, status: 'ok', detail: res.detail, author: res.author, reaction });
      log('ok', `${where}: ${res.detail}`);
    } else if (res.status === 'already') {
      already++;
      results.push({ name, status: 'already', detail: res.detail, author: res.author, reaction });
      log('ok', `${where}: ya tenía ${reaction}`);
    } else if (res.status === 'partial') {
      fail++;
      results.push({ name, status: 'partial', detail: res.detail, author: res.author, reaction });
      log('warn', `${where}: ${res.detail}`);
      consecutiveBlocks = 0;
    } else if (res.status === 'unverified') {
      skipped++;
      results.push({ name, status: 'unverified', detail: res.detail, author: res.author, reaction });
      log('warn', `${where}: ${res.detail} (no verificado)`);
    } else if (res.status === 'skip') {
      skipped++;
      results.push({ name, status: 'skip', detail: res.detail, block: res.block || 'block', reaction });
      log('warn', `${where}: ${res.detail}`);
      if (res.block && hardBlock(res.block)) {
        consecutiveBlocks++;
        if (consecutiveBlocks >= 2) {
          stoppedFlag = true;
          log('warn', 'Dos bloqueos consecutivos: se detiene este equipo');
          break;
        }
      } else {
        consecutiveBlocks = 0;
      }
    } else {
      fail++;
      results.push({ name, status: 'fail', detail: res.detail, author: res.author, reaction });
      log('err', `${where}: ${res.detail}`);
      consecutiveBlocks = 0;
    }

    if (i < order.length - 1) {
      // No se relanza la app entre cuentas: openMenu ya lleva al feed (pestaña
      // Inicio o gesto lateral) y el relanzamiento costaba 4-8 s por cuenta.
      try {
        await sleepStop(paceDelay(pace, 'accountMin', 'accountMax'));
      } catch (e) {
        stoppedFlag = true;
        break;
      }
    }
  }

  if (returnToStart && initialAccount && !stoppedFlag) {
    setState('run', `Volviendo a ${initialAccount}.`);
    let back = { ok: false };
    try {
      const cur = await accounts.currentAccount(deviceId);
      if (accounts.plain(cur) === accounts.plain(initialAccount)) back = { ok: true };
      else back = await accounts.switchTo(deviceId, initialAccount);
    } catch (e) {
      back = { ok: false };
    }
    if (!back.ok) {
      back = { ok: await accounts.pickFromChooser(deviceId, initialAccount).catch(() => false) };
    }
    if (!back.ok) log('warn', `No se pudo volver a ${initialAccount}`);
  }

  const okCount = ok + already;
  const summary = `${okCount} OK, ${skipped} omitidas, ${fail} fallos de ${order.length}`;
  const finalState = fail > 0 ? 'err' : (skipped > 0 ? 'skip' : 'ok');
  setState(finalState, summary);
  log(finalState === 'err' ? 'err' : (finalState === 'skip' ? 'warn' : 'ok'), summary);

  return {
    ok: fail === 0 && !stoppedFlag,
    stopped: stoppedFlag,
    okCount,
    fail,
    skipped,
    summary,
    reactions: reactionList,
    accounts: results
  };
  } finally {
    clearInterval(portraitGuard);
    await ui.forcePortrait(deviceId);
  }
}

module.exports = { runFacebookLoop };


