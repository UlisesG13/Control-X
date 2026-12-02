'use strict';

// Genera devices.json para la PC nueva.
//
// Los numeros (#1, #2, ...) los asigna CXT Group Control segun el orden en que
// se conectan los telefonos. Este script asigna roles por rango para no tener
// que editar el archivo a mano:
//
//   node scripts/setup-devices.js --x 1-20 --fb 21-40
//   node scripts/setup-devices.js --x 1-10 --fb 11-60   (mas equipos FB)
//
// Opciones:
//   --x RANGO        equipos de X          (default: 1-20)
//   --fb RANGO       equipos de Facebook   (default: 21-40)
//   --x-browser B    brave|firefox         (default: brave)
//   --fb-browser B   brave|firefox         (default: brave)
//   --dry            muestra el resultado y no escribe
//
// Hace copia de seguridad del devices.json anterior (devices.json.bak-FECHA).

const fs = require('fs');
const path = require('path');
const { ROOT, log } = require('./lib');

const FILE = path.join(ROOT, 'devices.json');

function arg(name, def) {
  const i = process.argv.indexOf('--' + name);
  if (i >= 0 && process.argv[i + 1] && !process.argv[i + 1].startsWith('--')) {
    return process.argv[i + 1];
  }
  return def;
}

function nums(spec) {
  const out = [];
  for (const p of String(spec || '').split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(p);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      for (let n = Math.min(a, b); n <= Math.max(a, b); n++) out.push(n);
    } else if (/^\d+$/.test(p)) {
      out.push(Number(p));
    }
  }
  return [...new Set(out)].sort((a, b) => a - b);
}

function browser(name) {
  return String(name || '').toLowerCase() === 'firefox' ? 'firefox' : 'brave';
}

const dry = process.argv.includes('--dry');
const xNos = nums(arg('x', '1-20'));
const fbNos = nums(arg('fb', '21-40'));
const overlap = xNos.filter(n => fbNos.includes(n));
if (overlap.length) {
  log('error: equipos en X y Facebook a la vez: ' + overlap.join(', '));
  process.exit(1);
}
if (!xNos.length && !fbNos.length) {
  log('error: no hay equipos; usa --x 1-20 --fb 21-40');
  process.exit(1);
}

const conf = {
  defaults: { platform: 'x', browser: 'brave', maxAccounts: 0, profile: '', navMode: 'direct' }
};
for (const n of xNos) {
  conf[String(n)] = {
    platform: 'x',
    browser: browser(arg('x-browser', 'brave')),
    maxAccounts: 0,
    profile: '',
    navMode: 'direct'
  };
}
for (const n of fbNos) {
  conf[String(n)] = {
    platform: 'facebook',
    browser: browser(arg('fb-browser', 'brave')),
    maxAccounts: Number(arg('fb-accounts', 0)) || 0,
    profile: '',
    navMode: 'direct'
  };
}

log('X: ' + (xNos.length ? xNos[0] + '..' + xNos[xNos.length - 1] + ' (' + xNos.length + ')' : 'ninguno'));
log('Facebook: ' + (fbNos.length ? fbNos[0] + '..' + fbNos[fbNos.length - 1] + ' (' + fbNos.length + ')' : 'ninguno'));

if (dry) {
  log('(--dry) no se escribe nada');
  process.exit(0);
}

if (fs.existsSync(FILE)) {
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  const backup = FILE + '.bak-' + stamp;
  fs.copyFileSync(FILE, backup);
  log('copia de seguridad: ' + path.basename(backup));
}
fs.writeFileSync(FILE, JSON.stringify(conf, null, 2), 'utf8');
log('escrito ' + FILE);
