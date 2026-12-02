'use strict';

// Banco de pruebas de velocidad (sin dar Likes).
//
// Mide lo que cuesta cada paso del ciclo de Facebook en un equipo real:
// leer el selector de cuentas y cambiar de cuenta. Sirve para comprobar que
// los cambios de rendimiento funcionan antes de lanzar un lote.
//
//   node scripts/bench.js --device 22
//   node scripts/bench.js --device 22 --runs 2
//
// No publica, no da Like y no cambia contraseñas. Deja la cuenta con la que
// empezó (si puede).

const { findAdb } = require('../src/core/adb');
const { apiGet, log } = require('./lib');
const accounts = require('../src/facebook/accounts');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) {
    return process.argv[i + 1];
  }
  return def;
}

const no = String(arg('device', '22'));
const runs = Math.max(1, Number(arg('runs', 1)) || 1);

function ms(t0) {
  return Math.round((Date.now() - t0) / 100) / 10 + ' s';
}

(async () => {
  try {
    const st = await apiGet('/api/status');
    if (st.running) {
      log('bench: hay un lote en curso; espera a que termine');
      process.exit(2);
    }
  } catch (e) {
    log('bench: el puente no responde (' + e.message + ')');
    process.exit(2);
  }

  const list = await apiGet('/api/devices');
  const dev = (list.devices || []).find(d => String(d.no) === no);
  if (!dev) {
    log('bench: no existe el equipo #' + no);
    process.exit(2);
  }

  await findAdb();

  const times = [];
  for (let r = 1; r <= runs; r++) {
    let t = Date.now();
    const a = await accounts.listAccounts(dev.deviceId);
    const tList = Date.now() - t;
    log('#' + no + ' lectura ' + r + ': ' + (a.accounts || []).length + ' cuentas (' + ms(t) + ')');
    if (!a.accounts || !a.accounts.length) {
      log('bench: el selector no devolvio cuentas');
      process.exit(1);
    }

    // Cambiar a otra cuenta y volver, midiendo cada cambio.
    const other = a.accounts.find(n => n !== a.current) || a.accounts[0];
    const canSwitch = (a.accounts || []).length > 1;
    let tSw = null, tBack = null, sw = null;

    if (canSwitch) {
      t = Date.now();
      sw = await accounts.switchTo(dev.deviceId, other);
      tSw = Date.now() - t;
      log('#' + no + ' cambio a ' + other + ': ' + (sw.ok ? 'OK' : 'FALLO') + ' (' + ms(t) + ')');

      t = Date.now();
      const back = await accounts.switchTo(dev.deviceId, a.current || a.accounts[0]);
      tBack = Date.now() - t;
      log('#' + no + ' vuelta a ' + (a.current || a.accounts[0]) + ': ' +
        (back.ok ? 'OK' : 'FALLO') + ' (' + ms(t) + ')');
    }

    const total = tList + (tSw || 0) + (tBack || 0);
    times.push({ list: tList, sw: tSw, back: tBack, total });
  }

  const avg = k => Math.round(times.reduce((s, x) => s + (x[k] || 0), 0) / times.length);
  const perAccount = canSwitch(times) ? (times[0].sw || 0) : 0;
  log('---');
  log('Media: lectura ' + (avg('list') / 1000).toFixed(1) + ' s, ' +
    'cambio ' + (avg('sw') / 1000).toFixed(1) + ' s, ' +
    'vuelta ' + (avg('back') / 1000).toFixed(1) + ' s');
  if (perAccount) {
    log('Ritmo estimado de cambios: ' + (60000 / perAccount).toFixed(1) + ' cuentas/minuto/equipo');
  }
})().catch(e => { log('bench: error ' + e.message); process.exit(1); });

function canSwitch(times) {
  return times.some(x => x.sw != null);
}
