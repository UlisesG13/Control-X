'use strict';

// ADB: localización del ejecutable, comandos y forwards de DevTools.

const path = require('path');
const { run } = require('./util');

const ROOT = path.resolve(__dirname, '..', '..');

const ADB_CANDIDATES = [
  'C:\\Program Files (x86)\\androids\\tools\\adb.exe',
  'C:\\Program Files\\androids\\tools\\adb.exe',
  path.join(ROOT, '..', 'adb', 'adb.exe'),
  'adb'
];

let ADB = null;

async function findAdb() {
  for (const cand of ADB_CANDIDATES) {
    try {
      const r = await run(cand, ['version'], { encoding: 'utf8' });
      if (/Android Debug Bridge/i.test(r.stdout)) { ADB = cand; return cand; }
    } catch (e) { /* siguiente */ }
  }
  throw new Error('No se encontró adb.exe');
}

function adb(args, opts = {}) {
  if (!ADB) throw new Error('adb no inicializado');
  return run(ADB, args, opts);
}

function adbText(args) {
  return adb(args, { encoding: 'utf8' }).then(r => r.stdout.trim());
}

async function ensureForward(deviceId, port) {
  await adbText(['-s', deviceId, 'forward', `tcp:${port}`, 'localabstract:chrome_devtools_remote']);
}

async function removeForward(deviceId, port) {
  try { await adbText(['-s', deviceId, 'forward', '--remove', `tcp:${port}`]); } catch (e) { /* ignorar */ }
}

module.exports = { findAdb, adb, adbText, ensureForward, removeForward };
