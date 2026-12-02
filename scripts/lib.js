'use strict';

// Utilidades compartidas por los runners (X y Facebook).
// Rutas relativas al proyecto: no depende de %TEMP% ni de la PC actual.

const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const BASE = process.env.CX_BASE || 'http://127.0.0.1:8787';
const LOG_FILE = path.join(__dirname, 'runner.log');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function log(msg) {
  const line = new Date().toISOString() + ' ' + msg;
  console.log(line);
  try { fs.appendFileSync(LOG_FILE, line + '\n'); } catch (e) { /* sin log */ }
}

async function apiGet(p) {
  const r = await fetch(BASE + p, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' en ' + p);
  return await r.json();
}

async function apiPost(p, body) {
  const r = await fetch(BASE + p, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  return { status: r.status, body: j };
}

async function waitIdle(maxMs, label) {
  const end = Date.now() + (maxMs || 6 * 3600 * 1000);
  while (Date.now() < end) {
    try {
      const s = await apiGet('/api/status');
      if (!s.running) { log((label || 'espera') + ': puente libre'); return true; }
    } catch (e) { /* puente ocupado o caido */ }
    await sleep(10000);
  }
  return false;
}

async function submit(body, tries) {
  const max = tries || 240;
  for (let i = 0; i < max; i++) {
    try {
      const r = await apiPost('/api/run', body);
      if (r.body && r.body.ok) return true;
      if (r.status !== 409) {
        log('rechazado: ' + JSON.stringify(r.body));
        return false;
      }
    } catch (e) {
      log('error al enviar: ' + e.message);
    }
    await sleep(15000);
  }
  return false;
}

async function devicesPlatform(platform) {
  const spec = String(platform === 'facebook'
    ? (process.env.CX_FB_DEVICES || '21-40')
    : (process.env.CX_X_DEVICES || '1-20'));
  const wanted = parseRanges(spec);
  for (let i = 0; i < 20; i++) {
    try {
      const j = await apiGet('/api/devices');
      if (Array.isArray(j.devices)) {
        return j.devices
          .filter(d => d.configured && wanted(d.no))
          .sort((a, b) => a.no - b.no);
      }
    } catch (e) { /* reintento */ }
    await sleep(3000);
  }
  return [];
}

// "21-40,45" -> funcion que dice si un numero entra.
// Se usa para no depender de un rango fijo al cambiar de PC o de equipos.
function parseRanges(spec) {
  const parts = String(spec || '').split(/[,\s]+/).filter(Boolean);
  const test = [];
  for (const p of parts) {
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(p);
    if (m) {
      const a = Number(m[1]), b = Number(m[2]);
      test.push(n => n >= Math.min(a, b) && n <= Math.max(a, b));
    } else if (/^\d+$/.test(p)) {
      const n = Number(p);
      test.push(x => x === n);
    }
  }
  if (!test.length) return () => false;
  return n => test.some(f => f(Number(n)));
}

// Lectura de cola tolerante: siempre devuelve un array de strings validos.
function readQueue(file) {
  try {
    const raw = fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '').trim();
    let a = JSON.parse(raw);
    if (!Array.isArray(a)) a = a ? [a] : [];
    return a.map(String).filter(s => /^https?:\/\//i.test(s));
  } catch (e) {
    return [];
  }
}

// Escritura atomica: evita dejar el archivo a medias si se corta la energia.
function writeFileAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
  try { fs.renameSync(tmp, file); } catch (e) {
    try { fs.copyFileSync(tmp, file); fs.unlinkSync(tmp); } catch (e2) { /* ultimo recurso */ }
  }
}

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); }
  catch (e) { return fallback; }
}

function writeJsonAtomic(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 1), 'utf8');
  try { fs.renameSync(tmp, file); } catch (e) {
    try { fs.copyFileSync(tmp, file); fs.unlinkSync(tmp); } catch (e2) { /* ultimo recurso */ }
  }
}

async function logSeq() {
  try {
    const j = await apiGet('/api/log?since=0');
    const e = j.entries || [];
    return e.length ? e[e.length - 1].seq : 0;
  } catch (e) {
    return 0;
  }
}

module.exports = {
  ROOT, BASE, LOG_FILE, sleep, log,
  apiGet, apiPost, waitIdle, submit, devicesPlatform, parseRanges,
  readQueue, writeFileAtomic, readJson, writeJsonAtomic, logSeq
};
