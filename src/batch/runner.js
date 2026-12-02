'use strict';

// Lote: cola de dispositivos, concurrencia, slots y resumen.

const { state, acquireSlot, resetSlots } = require('../core/state');
const { log, broadcast } = require('../core/logger');
const { sleepStop } = require('../core/errors');
const { sleep } = require('../core/util');
const { add: addHistory } = require('../core/history');
const {
  MAX_SLOTS, normalizeOnlyAccounts, normalizePace, paceDelay,
  resolveDeviceCfg, normalizeDeviceCfg, loadDevicesConfig
} = require('../core/config');
const { getWsapi, getDevicesConfig, setDevicesConfig } = require('../core/appstate');
const { doDevice, combineDeviceResults } = require('./device');
async function runBatch(action, deviceIds, concurrency, opts) {
  if (state.running) throw new Error('Ya hay una tarea en curso');
  // Lock atómico: se toma antes de cualquier await para que dos peticiones
  // simultáneas no arranquen dos lotes y agoten los slots.
  state.running = true;
  state.paused = false;
  state.stop = false;
  resetSlots();

  // Mejora 2: devices.json se relee en cada lote.
  setDevicesConfig(loadDevicesConfig());
  const pace = normalizePace(opts && opts.pace);
  const runOpts = { ...(opts || {}), devicesConfig: getDevicesConfig(), pace };
  const onlyAll = normalizeOnlyAccounts(opts && opts.onlyAccounts);
  const onlyByDev = (opts && opts.onlyAccountsByDevice) || {};

  let devices;
  try {
    const all = await getWsapi().devices();
    const set = new Set(deviceIds);
    devices = all.filter(d => set.has(d.deviceId));
    if (!devices.length) throw new Error('No se encontró ninguno de los dispositivos indicados');
  } catch (e) {
    state.running = false;
    throw new Error(e.message);
  }

  state.total = devices.length;
  state.done = 0;
  state.ok = 0;
  state.fail = 0;
  state.skipped = 0;
  state.accountsOk = 0;
  state.accountsFail = 0;
  state.current.clear();

  broadcast({ type: 'start', total: devices.length, action });
  log('info', `Inicio: ${devices.length} dispositivo(s), acción "${action}", concurrencia ${concurrency}`);
  log('info', `Ritmo: pausas ${pace.accountMin}-${pace.accountMax} ms entre cuentas, ${pace.browserMin}-${pace.browserMax} ms entre navegadores`);

  const queue = devices.slice();
  const startedAt = Date.now();
  // Cuentas reales observadas en esta corrida (por equipo y navegador).
  // Se arman en vivo, porque las cuentas cambian cuando banean una.
  const accountStats = [];

  // Espera mientras el lote esté en pausa (se comprueba entre equipos y
  // entre navegadores; nunca corta una cuenta a medias).
  const waitWhilePaused = async () => {
    while (state.paused && !state.stop) await sleep(400);
  };

  const worker = async () => {
    while (queue.length && !state.stop) {
      await waitWhilePaused();
      if (state.stop) break;
      const dev = queue.shift();
      let devOpts;
      try {
        // Se conserva el resto de opciones (postUrl, returnToStart…) y se
        // superponen solo los campos de configuración del dispositivo.
        devOpts = { ...runOpts, ...resolveDeviceCfg(dev, runOpts) };
      } catch (e) {
        devOpts = { ...runOpts, ...normalizeDeviceCfg({}, getDevicesConfig().defaults) };
      }

      // En profileloop se recorren todos los navegadores configurados:
      // por defecto Brave y Firefox, uno después del otro en el mismo móvil.
      // En Facebook hay una sola "pasada" (la app nativa), sin navegadores.
      const platform = action === 'fbloop'
        ? 'facebook'
        : (devOpts.platform === 'facebook' ? 'facebook' : 'x');
      const browsers = platform === 'facebook'
        ? ['facebook']
        : ((action === 'profileloop' && Array.isArray(devOpts.browsers) && devOpts.browsers.length)
          ? devOpts.browsers.slice()
          : [devOpts.browser]);

      const rawOnly = (opts && opts.onlyAccounts) || [];
      const rawByDev = (opts && opts.onlyAccountsByDevice) || {};
      const fbOnlyRaw = rawByDev[String(dev.no)] || rawByDev[dev.deviceId] || rawOnly;
      const onlyAccounts = platform === 'facebook'
        ? (Array.isArray(fbOnlyRaw) ? fbOnlyRaw.map(x => String(x || '').trim()).filter(Boolean) : [])
        : normalizeOnlyAccounts(onlyByDev[String(dev.no)] || onlyByDev[dev.deviceId] || onlyAll);

      if (platform === 'facebook') {
        log('info',
          `#${dev.no} Facebook, reacción=${(opts && opts.reaction) || 'Like'}` +
          (onlyAccounts.length ? `, cuentas: ${onlyAccounts.join(', ')}` : ', todas las cuentas'),
          { deviceId: dev.deviceId, no: dev.no, platform });
      } else {
        log('info',
          `#${dev.no} config: ${browsers.join(' + ')}, maxAccounts=${devOpts.maxAccounts || 'todas'}, ` +
          (devOpts.profile
            ? `perfil de la publicación=@${devOpts.profile}, `
            : 'cuentas: las del navegador (rotativas), ') +
          `navMode=${devOpts.navMode}` +
          (onlyAccounts.length ? `, solo cuentas: ${onlyAccounts.map(h => '@' + h).join(', ')}` : ''),
          { deviceId: dev.deviceId, no: dev.no, platform });
      }

      const parts = [];
      for (const browser of browsers) {
        if (state.stop) break;
        await waitWhilePaused();
        if (state.stop) break;
        let slot = null;
        try {
          slot = acquireSlot(dev.deviceId);
        } catch (e) {
          parts.push({ browser, r: { ok: false, fail: 1, skipped: 0, okCount: 0, error: e.message } });
          break;
        }
        if (browsers.length > 1) {
          log('info', `#${dev.no} navegador ${browser === 'firefox' ? 'Firefox' : 'Brave'}`,
            { deviceId: dev.deviceId, no: dev.no });
        }
        if (parts.length && !state.stop) {
          // Pausa entre Brave y Firefox para no encadenar acciones.
          try { await sleepStop(paceDelay(pace, 'browserMin', 'browserMax')); } catch (e) { break; }
        }
        const r = await doDevice(dev, action, slot, {
          ...devOpts, browser, onlyAccounts, platform,
          reaction: opts && opts.reaction
        });
        parts.push({ browser, r });
      }

      const r = combineDeviceResults(parts, browsers.length);
      for (const a of (r.accounts || [])) {
        if (!a || !a.handle) continue;
        accountStats.push({ no: dev.no, browser: a.browser || '', handle: a.handle, status: a.status || '' });
      }
      state.done++;
      state.skipped += Number(r.skipped || 0);
      state.accountsOk += Number(r.okCount || 0);
      state.accountsFail += Number(r.fail || 0);
      if (r.stopped) { /* detenido a propósito: no cuenta como OK ni fallo */ }
      else if (r.ok) state.ok++; else state.fail++;
      const st = r.stopped ? 'stop' : ((r.fail > 0 || !r.ok) ? 'err' : (r.skipped > 0 ? 'skip' : 'ok'));
      state.current.set(dev.deviceId, { state: st, msg: r.summary });
      broadcast({ type: 'device', deviceId: dev.deviceId, no: dev.no, state: st, msg: r.summary });
      log(st === 'err' ? 'err' : ((st === 'skip' || st === 'stop') ? 'warn' : 'ok'),
        `#${dev.no} ${r.summary}`, { deviceId: dev.deviceId, no: dev.no });
      broadcast({
        type: 'progress', done: state.done, total: state.total,
        ok: state.ok, fail: state.fail, skipped: state.skipped,
        accountsOk: state.accountsOk, accountsFail: state.accountsFail
      });
    }
  };

  const n = Math.max(1, Math.min(concurrency, MAX_SLOTS, devices.length));
  await Promise.all(Array.from({ length: n }, worker));

  state.running = false;
  const stopped = state.stop;
  broadcast({
    type: 'done', ok: state.ok, fail: state.fail, skipped: state.skipped,
    accountsOk: state.accountsOk, accountsFail: state.accountsFail,
    total: state.total, stopped
  });
  log(stopped ? 'warn' : 'info',
    (stopped ? 'Detenido' : 'Terminado') +
    `: ${state.ok} dispositivos OK, ${state.skipped} cuentas omitidas, ` +
    `${state.fail} fallos de ${state.total}`);

  state.paused = false;
  try {
    addHistory({
      at: new Date().toISOString(),
      action,
      platform: (action === 'fbloop' || (opts && opts.platform === 'facebook')) ? 'facebook' : 'x',
      reaction: (opts && Array.isArray(opts.reactions) && opts.reactions.length)
        ? opts.reactions.join('+')
        : ((opts && opts.reaction) || ''),
      postUrl: (opts && opts.postUrl) || '',
      profile: (opts && opts.profile) || '',
      speed: (opts && opts.speedName) || '',
      browsers: action === 'fbloop'
        ? ['facebook']
        : ((opts && Array.isArray(opts.browsers)) ? opts.browsers.slice() : null),
      // Cuentas concretas que se usaron (leidas del navegador en vivo).
      accounts: accountStats.slice(0, 2000),
      devices: devices.map(d => ({ id: d.deviceId, no: d.no })),
      total: state.total,
      done: state.done,
      ok: state.ok,
      skipped: state.skipped,
      fail: state.fail,
      accountsOk: state.accountsOk,
      accountsFail: state.accountsFail,
      stopped,
      durationMs: Date.now() - startedAt
    });
  } catch (e) { /* el historial no debe romper el lote */ }
}

// ---------------------------------------------------------------- servidor

module.exports = { runBatch };

