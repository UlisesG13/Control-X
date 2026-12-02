'use strict';

// Runner de Facebook:
// - Lee scripts/fb-queue.json: [{ url, author, text }, ...]
// - Procesa TODAS las publicaciones en un solo lote: cada perfil da Like a
//   todas seguidas (menos cambios de cuenta y menos bloqueos).
// - Cuenta los Likes confirmados por publicacion y reintenta las cuentas
//   pendientes hasta llegar a la meta (CX_FB_GOAL, por defecto 100).
// - Guarda el avance en scripts/fb-state.json: un reinicio del puente o del
//   runner no pierde lo ya confirmado.

const path = require('path');
const {
  sleep, log, waitIdle, submit, devicesPlatform, readJson, writeJsonAtomic, apiGet
} = require('./lib');

const QUEUE = path.join(__dirname, 'fb-queue.json');
const STATE = path.join(__dirname, 'fb-state.json');
const GOAL = Number(process.env.CX_FB_GOAL || 100);
const CONC = Number(process.env.CX_FB_CONC || 10);
const MAX_ROUNDS = Number(process.env.CX_FB_ROUNDS || 4);

function readPosts() {
  const a = readJson(QUEUE, []);
  if (!Array.isArray(a)) return [];
  return a
    .map(p => (typeof p === 'string'
      ? { url: p.trim(), author: '', text: '' }
      : { url: String((p && p.url) || '').trim(), author: String((p && p.author) || '').trim(), text: String((p && p.text) || '').trim() }))
    .filter(p => /^https?:\/\//i.test(p.url));
}

function loadState() {
  const s = readJson(STATE, {}) || {};
  if (!s.confirmed || typeof s.confirmed !== 'object') s.confirmed = {};
  return s;
}

// Junta los Likes confirmados del log del puente desde `base`.
// Cada linea: "Cuenta 3/5 Nombre [2/7]: Like aplicada|ya tenia ..."
function collect(entries, base, state) {
  for (const e of entries) {
    if (e.seq <= base) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (Like aplicada|ya ten)/i.exec(e.msg || '');
    if (!m) continue;
    const k = String(Number(m[2]) - 1);
    const key = String(e.no || '') + '|' + m[1].trim();
    const arr = state.confirmed[k] || (state.confirmed[k] = []);
    if (!arr.includes(key)) arr.push(key);
  }
}

function count(state, k) {
  return (state.confirmed[String(k)] || []).length;
}

// Cuentas que fallaron en la ultima pasada para una publicacion.
function pendingFor(entries, base, k) {
  const out = {};
  for (const e of entries) {
    if (e.seq <= base) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: Like no confirmada/i.exec(e.msg || '');
    if (!m) continue;
    if (Number(m[2]) - 1 !== k) continue;
    const key = String(e.no || '');
    if (!key) continue;
    (out[key] = out[key] || []);
    const name = m[1].trim();
    if (!out[key].includes(name)) out[key].push(name);
  }
  return out;
}

async function pass(posts, onlyByDevice) {
  const devs = await devicesPlatform('facebook');
  if (!devs.length) { log('fb: sin dispositivos; reintento'); return false; }
  const ids = onlyByDevice
    ? devs.filter(d => Object.keys(onlyByDevice).includes(String(d.no))).map(d => d.deviceId)
    : devs.map(d => d.deviceId);
  if (!ids.length) return false;
  const body = {
    action: 'fbloop',
    platform: 'facebook',
    deviceIds: ids,
    concurrency: Math.min(CONC, ids.length),
    postUrl: posts[0].url,
    posts,
    reaction: 'like',
    reactions: ['like'],
    returnToStart: false
  };
  if (onlyByDevice) body.onlyAccountsByDevice = onlyByDevice;
  log('fb: lote de ' + posts.length + ' publicacion(es) en ' + ids.length + ' equipos');
  return submit(body);
}

async function currentSeq() {
  try {
    const j = await apiGet('/api/log?since=0');
    const e = j.entries || [];
    return e.length ? e[e.length - 1].seq : 0;
  } catch (e) { return 0; }
}

async function logEntries() {
  try {
    const j = await apiGet('/api/log?since=0');
    return j.entries || [];
  } catch (e) { return []; }
}

(async () => {
  log('--- FB runner listo (meta ' + GOAL + ', cola: ' + QUEUE + ')');
  for (;;) {
    try {
      const posts = readPosts();
      const state = loadState();
      const pending = posts.filter(p => {
        const k = posts.indexOf(p);
        return count(state, k) < GOAL;
      });
      if (!pending.length) { await sleep(30000); continue; }

      if (!(await waitIdle(8 * 3600 * 1000, 'fb'))) continue;

      // Pase principal con todas las publicaciones pendientes de la cola.
      const batch = pending.slice(0, 20);
      const base = await currentSeq();
      if (!(await pass(batch))) continue;
      if (!(await waitIdle(6 * 3600 * 1000, 'fb principal'))) continue;
      let entries = await logEntries();
      collect(entries, base, state);
      writeJsonAtomic(STATE, state);

      for (let k = 0; k < batch.length; k++) {
        log('fb: post ' + (k + 1) + ' confirmados=' + count(state, k) + ' ' + batch[k].url);
      }

      // Reintentos por publicacion hasta llegar a la meta.
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const need = [];
        for (let k = 0; k < batch.length; k++) if (count(state, k) < GOAL) need.push(k);
        if (!need.length) break;

        for (const k of need) {
          const pend = pendingFor(entries, base, k);
          const keys = Object.keys(pend);
          if (!keys.length) continue;
          log('fb: reintento post ' + (k + 1) + ' en ' + keys.length + ' equipo(s)');
          if (!(await pass([batch[k]], pend))) continue;
          if (!(await waitIdle(4 * 3600 * 1000, 'fb retry'))) continue;
          entries = await logEntries();
          collect(entries, base, state);
          writeJsonAtomic(STATE, state);
          log('fb: post ' + (k + 1) + ' confirmados tras reintento=' + count(state, k));
        }
      }

      for (let k = 0; k < batch.length; k++) {
        log('fb: FINAL post ' + (k + 1) + '=' + count(state, k) + ' ' + batch[k].url);
      }

      // Quita de la cola solo las que alcanzaron la meta.
      const doneUrls = batch.filter((p, k) => count(state, k) >= GOAL).map(p => p.url);
      if (doneUrls.length) {
        const rest = readPosts().filter(p => !doneUrls.includes(p.url));
        writeJsonAtomic(QUEUE, rest);
        log('fb: salieron ' + doneUrls.length + ' de la cola; quedan ' + rest.length);
      } else {
        // Sin avance: espera antes de volver a intentar.
        log('fb: sin publicaciones en meta; esperando 5 min');
        await sleep(5 * 60 * 1000);
      }
    } catch (e) {
      log('fb: error de ciclo: ' + e.message);
      await sleep(15000);
    }
  }
})().catch(e => { log('fb: ERROR FATAL ' + e.message); process.exit(1); });
