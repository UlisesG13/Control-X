'use strict';

// Firefox: recorrido de cuentas (cambio, suspension, Like y vuelta al feed).

const { ffBringFront, ffNavigate, ffDump, ffDumpNoPromo, ffIsLoginWall } = require('./ui');
const { ffAccounts, ffSwitchTo, ffCheckSuspension } = require('./accounts');
const { ffLikePostVisual, ffLikePost, ffOpenLatestPost } = require('./like');
const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped, skipError } = require('../core/errors');
const {
  normalizeMaxAccounts, normalizeOnlyAccounts, normalizePace, paceDelay, X_URL
} = require('../core/config');
async function runProfileLoopFirefox(deviceId, opts, ctx) {
  const profile = (opts && opts.profile) || '';
  // El perfil solo se usa si NO hay URLs de publicaciones (Like a la ultima
  // publicacion de esa cuenta). Con URLs se puede operar cualquier cuenta.
  const postUrl = (opts && opts.postUrl) || '';
  // Varias publicaciones en la misma sesión de cuenta.
  const posts = [...new Set((Array.isArray(opts && opts.posts) ? opts.posts : [])
    .map(u => String(u || '').trim()).filter(Boolean))];
  if (!posts.length && postUrl) posts.push(postUrl);
  const returnToStart = !opts || opts.returnToStart !== false;
  const maxAccounts = normalizeMaxAccounts(opts && opts.maxAccounts);
  const onlyAccounts = normalizeOnlyAccounts(opts && opts.onlyAccounts);
  const navMode = opts && opts.navMode === 'xsearch' ? 'xsearch' : 'direct';

  const state = msg => ctx.setState('run', msg);
  const note = (level, msg) => ctx.log(level, msg);
  const pace = normalizePace(opts && opts.pace);

  if (navMode === 'xsearch') {
    note('warn', 'navMode=xsearch solo aplica a Brave; en Firefox se usa direct');
  }

  await ffBringFront(deviceId);
  await sleep(1500);

  state('Leyendo las cuentas de Firefox…');
  const list = await ffAccounts(deviceId);
  if (!list.handles.length) throw new Error('Firefox no tiene cuentas de X');
  note('info', `Cuentas en Firefox: ${list.handles.map(h => '@' + h).join(', ')}`);

  const start = list.current || list.handles[0];
  let order;
  if (onlyAccounts.length) {
    const missing = onlyAccounts.filter(h => !list.handles.includes(h));
    for (const h of missing) note('warn', `@${h}: no está en la lista de Firefox; se omite`);
    order = onlyAccounts.filter(h => list.handles.includes(h));
    if (!order.length) throw new Error('Ninguna de las cuentas indicadas está en Firefox');
    note('info', `Solo cuentas indicadas: ${order.map(h => '@' + h).join(', ')}`);
  } else {
    const limit = maxAccounts > 0 ? maxAccounts : list.handles.length;
    order = [start, ...list.handles.filter(h => h !== start)].slice(0, limit);
  }
  note('info', `Cuenta inicial @${start}. Orden: ${order.map(h => '@' + h).join(' → ')}`);
  if (!onlyAccounts.length && maxAccounts > 0 && order.length < maxAccounts) {
    note('info', `Solo hay ${order.length} cuenta(s); maxAccounts=${maxAccounts}. Se procesan todas, no es un fallo.`);
  }
  if (posts.length) {
    note('info', `Publicaciones del ciclo: ${posts.join(' | ')}`);
  } else {
    note('warn', 'Sin URL de post: se intentará detectar la última publicación (puede fallar en Firefox)');
  }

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
    let wasSkip = false;
    try {
      if (i > 0 || handle !== start) {
        state(`${prefix}: cambiando de cuenta…`);
        await ffSwitchTo(deviceId, handle);
        note('info', `${prefix}: cambio verificado`);
      }

      // El aviso de suspensión de X vive en el home de la cuenta
      // ("Your account is suspended"), no en el perfil que se visita.
      // El banner puede tardar varios segundos en renderizarse: se sondea.
      state(`${prefix}: comprobando suspensión…`);
      await ffNavigate(deviceId, 'https://x.com/home');
      // El banner de suspension viene en el HTML inicial; no hace falta
      // esperar 10 s por cuenta. Tres lecturas cortas cubren el renderizado.
      let susHome = null;
      for (let k = 0; k < 3 && !susHome; k++) {
        await sleepStop(k === 0 ? 700 : 900);
        susHome = await ffCheckSuspension(deviceId, 'home_sus' + k);
      }
      if (susHome) throw skipError(susHome.kind);

      if (posts.length) {
        const failedPosts = [];
        for (let pi = 0; pi < posts.length; pi++) {
          const target = posts[pi];
          const ptag = posts.length > 1 ? ` [${pi + 1}/${posts.length}]` : '';
          try {
            state(`${prefix}: abriendo la publicación${ptag}.`);
            const r = await ffLikePostVisual(deviceId, target);
            if (r.unverified) {
              failedPosts.push(`post ${pi + 1}: sin verificar`);
              note('warn', `${prefix}${ptag}: Like sin verificar (no se cuenta como OK)`);
            } else if (r.already) {
              note('ok', `${prefix}${ptag}: ya tenía Like (${r.before})`);
            } else {
              note('ok', `${prefix}${ptag}: Like OK - ${r.after}`);
            }
          } catch (err) {
            if (err && (err.stopped || err.skip)) throw err;
            failedPosts.push(`post ${pi + 1}: ${err.message}`);
            note('err', `${prefix}${ptag}: ${err.message}`);
          }
        }
        if (failedPosts.length) throw new Error('Like incompleto: ' + failedPosts.join('; '));
        ok++;
      } else {
        if (!profile) throw new Error('Sin URL de publicacion y sin perfil (@usuario): nada que abrir');
        state(`${prefix}: abriendo @${profile}.`);
        await ffOpenLatestPost(deviceId, profile);
        state(`${prefix}: Like a la última publicación.`);
        const res = await ffLikePost(deviceId);
        if (res.unverified) {
          skipped++;
          wasSkip = true;
          skips.push(`@${handle}: Like sin verificar`);
          note('warn', `${prefix}: Like sin verificar (no se cuenta como OK)`);
        } else {
          if (res.already) {
            note('ok', `${prefix}: ya tenía Like (${res.before})`);
          } else {
            note('ok', `${prefix}: Like OK - ${res.after}`);
          }
          ok++;
        }
      }
    } catch (e) {
      if (e && e.stopped) {
        note('warn', 'Detenido por el usuario');
        break;
      }
      if (e && e.skip) {
        skipped++;
        wasSkip = true;
        skips.push(`@${handle}: ${e.message}`);
        note('warn', `@${handle}: ${e.message}`);
        // Sin Like y sin volver al feed: se pasa de inmediato a la siguiente.
      } else {
        // Igual que en Brave: si el fallo fue por suspensión/rate limit,
        // se marca como omitida y no como fallo real.
        let sus = null;
        try { sus = await ffCheckSuspension(deviceId, 'fail_sus'); } catch (x) {}
        if (sus) {
          const skipMsg = skipError(sus.kind).message;
          skipped++;
          wasSkip = true;
          skips.push(`@${handle}: ${skipMsg}`);
          note('warn', `@${handle}: ${skipMsg}`);
        } else {
          // Sesión caducada: la página de X muestra el login.
          let loginWall = false;
          try { loginWall = ffIsLoginWall(await ffDumpNoPromo(deviceId, 'loginwall')); } catch (x) {}
          if (loginWall) {
            skipped++;
            wasSkip = true;
            skips.push(`@${handle}: sesión caducada, se omite`);
            note('warn', `@${handle}: sesión caducada, se omite`);
          } else {
            problems.push(`@${handle}: ${e.message}`);
            note('err', `${prefix}: ${e.message}`);
          }
        }
      }
    }

    // Volver al feed antes de cambiar de cuenta (salvo omisión o parada).
    if (!wasSkip && !(ctx.stopped && ctx.stopped())) {
      try {
        await ffNavigate(deviceId, 'https://x.com/home');
        await sleep(2500);
      } catch (e) { /* el siguiente cambio de cuenta vuelve a navegar */ }
    }
    // Pausa humana entre cuentas (reduce el riesgo de baneo).
    if (i < order.length - 1 && !(ctx.stopped && ctx.stopped())) {
      await sleepStop(paceDelay(pace, 'accountMin', 'accountMax'));
    }
  }

  if (returnToStart && start && order[order.length - 1] !== start &&
      !(ctx.stopped && ctx.stopped())) {
    try {
      state(`Volviendo a la cuenta inicial @${start}…`);
      await ffSwitchTo(deviceId, start);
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
  // Cuentas REALES de esta corrida (leidas de Firefox), no de la config.
  const accounts = order.map(h => {
    const failed = problems.some(p => p.startsWith('@' + h + ':'));
    const wasSkipped = skips.some(s => s.startsWith('@' + h + ':'));
    return { handle: h, status: failed ? 'fail' : (wasSkipped ? 'skip' : 'ok') };
  });
  return { ok: problems.length === 0, okCount: ok, skipped, fail: problems.length, summary, accounts };
}

module.exports = { runProfileLoopFirefox };
