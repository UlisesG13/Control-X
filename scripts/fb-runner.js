'use strict';

// Runner de Facebook.
//
// - Lee scripts/fb-queue.json: [{ url, author, text }, ...]
// - Procesa TODAS las publicaciones en un solo lote: cada perfil da Like a
//   todas seguidas (menos cambios de cuenta y menos bloqueos).
// - Conteo por URL y por CUENTA (no por equipo): si la misma cuenta está en
//   dos teléfonos, el Like cuenta una vez. Así el número no se infla.
// - El conteo se toma por marca de tiempo, no por número de línea: si el
//   puente se reinicia a mitad del lote, no se pierde ni se duplica nada.
// - Cada pasada (principal, reintento, sin tope) se cuenta con SU propia
//   lista de publicaciones: el índice [k/M] del log siempre se traduce bien.
// - Tope adaptativo de cuentas por equipo para no dar Likes de más cuando la
//   meta ya está cubierta; si aun así falta, hace una pasada sin tope.
// - Publicaciones sin cuentas nuevas pasan a scripts/fb-stuck.json.

const path = require('path');
const {
  sleep, log, waitIdle, submit, devicesPlatform, readJson, writeJsonAtomic, apiGet
} = require('./lib');

const QUEUE = path.join(__dirname, 'fb-queue.json');
const STATE = path.join(__dirname, 'fb-state.json');
const STUCK = path.join(__dirname, 'fb-stuck.json');
const GOAL = Number(process.env.CX_FB_GOAL || 100);
const CONC = Number(process.env.CX_FB_CONC || 0);
const MAX_ROUNDS = Number(process.env.CX_FB_ROUNDS || 4);
// 0 = tope automatico (meta/equipos + margen), >0 = fijo, -1 = todas.
const PER_DEVICE = process.env.CX_FB_PER_DEVICE != null ? Number(process.env.CX_FB_PER_DEVICE) : 0;
const BUFFER = Number(process.env.CX_FB_BUFFER || 3);

// Ritmo entre cuentas (opcional): CX_FB_PACE="3000-8000".
const PACE = (() => {
  const raw = String(process.env.CX_FB_PACE || '').trim();
  const m = /^(\d+)\s*-\s*(\d+)$/.exec(raw);
  if (!m) return null;
  const a = Number(m[1]), b = Math.max(a, Number(m[2]));
  return { accountMin: a, accountMax: b, browserMin: 0, browserMax: 0 };
})();

function readPosts() {
  const a = readJson(QUEUE, []);
  if (!Array.isArray(a)) return [];
  return a
    .map(p => (typeof p === 'string'
      ? { url: p.trim(), author: '', text: '' }
      : {
        url: String((p && p.url) || '').trim(),
        author: String((p && p.author) || '').trim(),
        text: String((p && p.text) || '').trim()
      }))
    .filter(p => /^https?:\/\//i.test(p.url));
}

// Nombre comparable: sin acentos, minúsculas, espacios simples.
function normName(s) {
  return String(s || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/\s+/g, ' ').trim();
}

// El formato viejo guardaba "22|Nombre" por equipo. Ahora se guarda solo el
// nombre normalizado, para que la misma cuenta en dos telefonos cuente una vez.
function migrateConfirmed(confirmed) {
  for (const url of Object.keys(confirmed)) {
    const arr = confirmed[url];
    if (!Array.isArray(arr)) { confirmed[url] = []; continue; }
    const seen = new Set();
    const out = [];
    for (const v of arr) {
      const h = normName(String(v).replace(/^\d+\|/, ''));
      if (h && !seen.has(h)) { seen.add(h); out.push(h); }
    }
    confirmed[url] = out;
  }
  return confirmed;
}

function loadState() {
  const s = readJson(STATE, {}) || {};
  if (!s.confirmed || typeof s.confirmed !== 'object') s.confirmed = {};
  if (!s.stuck || typeof s.stuck !== 'object') s.stuck = {};
  migrateConfirmed(s.confirmed);
  return s;
}

// Likes confirmados desde `baseT` (ISO). El índice [k/M] se traduce a la URL
// usando la lista de publicaciones de ESA pasada.
function collect(entries, baseT, posts, state) {
  for (const e of entries) {
    if (!e.t || e.t <= baseT) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (Like aplicada|ya ten)/i.exec(e.msg || '');
    if (!m) continue;
    const post = posts[Number(m[2]) - 1];
    if (!post) continue;
    const key = normName(m[1]);
    if (!key) continue;
    const arr = state.confirmed[post.url] || (state.confirmed[post.url] = []);
    if (!arr.includes(key)) arr.push(key);
  }
}

function count(state, url) {
  return (state.confirmed[url] || []).length;
}

// Cuentas que fallaron (Like no verificado o error) en la pasada indicada.
function pendingFor(entries, baseT, k) {
  const out = {};
  for (const e of entries) {
    if (!e.t || e.t <= baseT) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (.+)$/.exec(e.msg || '');
    if (!m) continue;
    if (Number(m[2]) - 1 !== k) continue;
    if (!/Like no confirmada|No encontr|No se pudo aplicar|sin confirmar/i.test(m[4])) continue;
    const dev = String(e.no || '');
    if (!dev) continue;
    if (!out[dev]) out[dev] = [];
    const name = m[1].trim();
    if (!out[dev].some(x => normName(x) === normName(name))) out[dev].push(name);
  }
  return out;
}

function perDeviceCap(devCount) {
  if (PER_DEVICE < 0) return 0;
  if (PER_DEVICE > 0) return PER_DEVICE;
  return Math.max(2, Math.ceil(GOAL / Math.max(1, devCount)) + BUFFER);
}

async function pass(posts, onlyByDevice, capOverride) {
  const devs = await devicesPlatform('facebook');
  if (!devs.length) { log('fb: sin dispositivos; reintento'); return false; }
  const ids = onlyByDevice
    ? devs.filter(d => Object.keys(onlyByDevice).includes(String(d.no))).map(d => d.deviceId)
    : devs.map(d => d.deviceId);
  if (!ids.length) return false;
  const cap = capOverride != null ? capOverride : perDeviceCap(ids.length);
  const cfg = {};
  for (const d of devs) {
    cfg[String(d.no)] = { platform: 'facebook', maxAccounts: cap };
  }
  const body = {
    action: 'fbloop',
    platform: 'facebook',
    deviceIds: ids,
    concurrency: CONC > 0 ? Math.min(CONC, ids.length) : ids.length,
    deviceConfigs: cfg,
    postUrl: posts[0].url,
    posts,
    reaction: 'like',
    reactions: ['like'],
    returnToStart: false
  };
  if (PACE) body.pace = PACE;
  if (onlyByDevice) body.onlyAccountsByDevice = onlyByDevice;
  log('fb: lote de ' + posts.length + ' publicacion(es) en ' + ids.length +
    ' equipos, hasta ' + (cap || 'todas') + ' cuentas por equipo');
  return submit(body);
}

async function logEntries() {
  try {
    const j = await apiGet('/api/log?since=0');
    return j.entries || [];
  } catch (e) { return []; }
}

function moveToStuck(posts, state, reason) {
  const stuck = readJson(STUCK, []);
  const list = Array.isArray(stuck) ? stuck : [];
  for (const p of posts) {
    const item = { url: p.url, likes: count(state, p.url), reason, at: new Date().toISOString() };
    const i = list.findIndex(x => x && x.url === p.url);
    if (i >= 0) list[i] = item; else list.push(item);
    state.stuck[p.url] = item;
  }
  writeJsonAtomic(STUCK, list);
  writeJsonAtomic(STATE, state);
  const urls = posts.map(p => p.url);
  writeJsonAtomic(QUEUE, readPosts().filter(p => !urls.includes(p.url)));
  log('fb: ' + posts.length + ' publicacion(es) a fb-stuck.json (' + reason + ')');
}

async function main() {
  log('--- FB runner listo (meta ' + GOAL + ', equipos ' +
    (process.env.CX_FB_DEVICES || '21-40') + ', tope ' +
    (PER_DEVICE < 0 ? 'sin tope' : (PER_DEVICE || 'auto')) + ', cola: ' + QUEUE + ')');
  for (;;) {
    try {
      const posts = readPosts();
      const state = loadState();
      const pending = posts.filter(p => count(state, p.url) < GOAL);
      if (!pending.length) { await sleep(30000); continue; }

      if (!(await waitIdle(8 * 3600 * 1000, 'fb'))) continue;

      const batch = pending.slice(0, 20);
      const startCount = {};
      for (const p of batch) startCount[p.url] = count(state, p.url);

      // Contexto por publicacion: en que pasada se proceso por ultima vez y
      // con que indice, para leer bien el log de esa pasada.
      const ctx = new Map();
      const remember = (list, t0) => {
        for (let i = 0; i < list.length; i++) ctx.set(list[i].url, { baseT: t0, k: i });
      };

      const runPass = async (list, only, cap, label) => {
        const t0 = new Date().toISOString();
        if (!(await pass(list, only, cap))) return false;
        if (!(await waitIdle(4 * 3600 * 1000, label))) return false;
        const entries = await logEntries();
        collect(entries, t0, list, state);
        writeJsonAtomic(STATE, state);
        remember(list, t0);
        return true;
      };

      if (!(await runPass(batch, null, undefined, 'fb principal'))) continue;
      for (let k = 0; k < batch.length; k++) {
        log('fb: post ' + (k + 1) + ' confirmados=' + count(state, batch[k].url) +
          ' ' + batch[k].url);
      }

      // Reintentos: solo cuentas que fallaron en ese post.
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const need = batch.filter(p => count(state, p.url) < GOAL);
        if (!need.length) break;
        let entries = await logEntries();
        let tried = 0;
        for (const p of need) {
          const c = ctx.get(p.url);
          if (!c) continue;
          const pend = pendingFor(entries, c.baseT, c.k);
          if (!Object.keys(pend).length) continue;
          tried++;
          log('fb: reintento post ' + (c.k + 1) + ' en ' + Object.keys(pend).length + ' equipo(s)');
          if (!(await runPass([p], pend, 0, 'fb retry'))) continue;
          entries = await logEntries();
        }
        if (!tried) break;
      }

      // Si falta y ya no hay cuentas pendientes, una pasada SIN tope antes de
      // darla por agotada: el tope pudo dejar cuentas sin usar.
      let entries = await logEntries();
      const short = batch.filter(p => count(state, p.url) < GOAL);
      if (short.length) {
        const noPending = short.filter(p => {
          const c = ctx.get(p.url);
          return !c || Object.keys(pendingFor(entries, c.baseT, c.k)).length === 0;
        });
        if (noPending.length) {
          log('fb: pasada sin tope para ' + noPending.length + ' publicacion(es)');
          if (await runPass(noPending, null, 0, 'fb sin tope')) entries = await logEntries();
        }
      }

      // Clasificacion final.
      entries = await logEntries();
      const doneUrls = [];
      const exhausted = [];
      for (const p of batch) {
        const n = count(state, p.url);
        log('fb: FINAL post=' + n + ' ' + p.url);
        if (n >= GOAL) { doneUrls.push(p.url); continue; }
        const c = ctx.get(p.url);
        const noPending = !c || Object.keys(pendingFor(entries, c.baseT, c.k)).length === 0;
        const grew = n > (startCount[p.url] || 0);
        if (noPending || !grew) exhausted.push(p);
      }

      if (doneUrls.length) {
        writeJsonAtomic(QUEUE, readPosts().filter(p => !doneUrls.includes(p.url)));
        log('fb: salieron ' + doneUrls.length + ' de la cola (meta ' + GOAL + ')');
      }
      if (exhausted.length) moveToStuck(exhausted, state, 'sin avance o sin cuentas nuevas');
      if (!doneUrls.length && !exhausted.length) {
        log('fb: sin avance; esperando 5 min antes de reintentar');
        await sleep(5 * 60 * 1000);
      }
    } catch (e) {
      log('fb: error de ciclo: ' + e.message);
      await sleep(15000);
    }
  }
}

if (require.main === module) {
  main().catch(e => { log('fb: ERROR FATAL ' + e.message); process.exit(1); });
}

module.exports = { collect, pendingFor, loadState, migrateConfirmed, normName, count, perDeviceCap, readPosts };
