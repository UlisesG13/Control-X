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
  for (let i = 0; i < 20; i++) {
    try {
      const j = await apiGet('/api/devices');
      if (Array.isArray(j.devices)) {
        return j.devices
          .filter(d => d.configured && (platform === 'facebook'
            ? (d.no >= 21 && d.no <= 40)
            : (d.no >= 1 && d.no <= 20)))
          .sort((a, b) => a.no - b.no);
      }
    } catch (e) { /* reintento */ }
    await sleep(3000);
  }
  return [];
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
  apiGet, apiPost, waitIdle, submit, devicesPlatform,
  readQueue, writeFileAtomic, readJson, writeJsonAtomic, logSeq
};
