'use strict';

// Auditoria de capacidad de Facebook: cuantas cuentas hay realmente en cada
// telefono. Sirve para comprobar, antes de lanzar un lote, si el pool alcanza
// la meta (por ejemplo 200 cuentas).
//
//   node scripts/capacity.js                 # equipos 21-40, meta 100
//   node scripts/capacity.js --target 200    # exige 200 cuentas
//   node scripts/capacity.js --x             # cuenta tambien las cuentas de X
//   node scripts/capacity.js --json          # salida para otra herramienta
//
// Requiere el puente libre (sin lote en curso). Recorre los telefonos de uno
// en uno: abre el selector de perfiles, lee y vuelve al feed.

const {
  apiGet, devicesPlatform, parseRanges, log, sleep
} = require('./lib');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) {
    return process.argv[i + 1];
  }
  return def;
}

const target = Number(arg('target', process.env.CX_FB_TARGET || 100)) || 0;
const asJson = process.argv.includes('--json');
const withX = process.argv.includes('--x');
const only = String(arg('device', '')).trim();

async function accountsOf(deviceId) {
  for (let i = 0; i < 3; i++) {
    try {
      const r = await apiGet('/api/fb/accounts?deviceId=' + encodeURIComponent(deviceId));
      if (r && r.ok) return r;
      if (r && r.error) return { ok: false, error: r.error };
    } catch (e) {
      if (/409/.test(e.message)) return { ok: false, error: 'hay un lote en curso' };
    }
    await sleep(3000);
  }
  return { ok: false, error: 'sin respuesta' };
}

(async () => {
  let fbDevs = await devicesPlatform('facebook');
  if (only) fbDevs = fbDevs.filter(d => String(d.no) === only || String(d.deviceId) === only);
  if (!fbDevs.length) {
    log('no hay equipos de Facebook. Revisa CXT Group Control y devices.json');
    process.exit(2);
  }

  const rows = [];
  let total = 0;
  let failed = 0;
  for (const d of fbDevs) {
    const r = await accountsOf(d.deviceId);
    const names = (r && Array.isArray(r.accounts)) ? r.accounts : [];
    const cur = (r && r.current) || '';
    if (!names.length) failed++;
    rows.push({ no: d.no, name: d.name || '', current: cur, accounts: names, error: (r && r.error) || '' });
    total += names.length;
    if (!asJson) {
      const shown = names.length ? names.join(', ') : '(no se pudieron leer: ' + ((r && r.error) || '?') + ')';
      log('#' + d.no + ' [' + names.length + '] ' + shown);
    }
  }

  if (withX) {
    const spec = process.env.CX_X_DEVICES || '1-20';
    const wanted = parseRanges(spec);
    const xDevs = await devicesPlatform('x');
    let xTotal = 0;
    for (const d of xDevs) {
      if (!wanted(d.no)) continue;
      const r = await accountsOf(d.deviceId);
      const n = (r && Array.isArray(r.accounts)) ? r.accounts.length : 0;
      xTotal += n;
      if (!asJson) log('X #' + d.no + ' [' + n + ']');
    }
    if (!asJson) log('X total: ' + xTotal + ' cuenta(s) (' + xDevs.length + ' equipos)');
  }

  const avg = rows.length ? (total / rows.length) : 0;
  const min = rows.length ? Math.min(...rows.map(r => r.accounts.length)) : 0;
  const max = rows.length ? Math.max(...rows.map(r => r.accounts.length)) : 0;

  if (asJson) {
    console.log(JSON.stringify({
      ok: true, target, devices: rows.length, total, avg, min, max,
      perDevice: rows.map(r => ({ no: r.no, count: r.accounts.length, accounts: r.accounts }))
    }, null, 2));
    process.exit(0);
  }

  log('---');
  log('Equipos Facebook: ' + rows.length + ' (sin leer: ' + failed + ')');
  log('Cuentas visibles: ' + total + ' (min ' + min + ', max ' + max + ', media ' + avg.toFixed(1) + ')');
  if (failed) {
    log('AVISO: ' + failed + ' equipo(s) no se pudieron leer (lote en curso, app cerrada o');
    log('       el telefono no responde). El total esta incompleto: repite la auditoria.');
  } else if (target) {
    log('Meta: ' + target + ' -> ' + (total >= target
      ? 'ALCANZA (' + total + ' >= ' + target + ')'
      : 'NO ALCANZA (faltan ' + (target - total) + ' cuentas)'));
  }
  log('Lectura correcta = cuentas con sesion iniciada en el selector de la app.');
  log('Las que pidan contrasena no cuentan: hay que volver a iniciarlas a mano.');
  process.exit(0);
})().catch(e => { log('capacity: error ' + e.message); process.exit(1); });
