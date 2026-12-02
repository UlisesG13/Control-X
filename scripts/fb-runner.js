'use strict';

// Runner de Facebook.
//
// - Lee scripts/fb-queue.json: [{ url, author, text }, ...]
// - Procesa TODAS las publicaciones en un solo lote: cada perfil da Like a
//   todas seguidas (menos cambios de cuenta y menos bloqueos).
// - Cuenta los Likes confirmados por publicacion (clave = URL, no indice) y
//   reintenta solo las cuentas pendientes hasta la meta (CX_FB_GOAL = 100).
// - Guarda el avance en scripts/fb-state.json: reiniciar el puente o el
//   runner no pierde lo ya confirmado.
// - Si una publicacion ya no tiene cuentas nuevas que puedan dar Like (todas
//   dieron Like o piden contrasena), la pasa a scripts/fb-stuck.json con el
//   conteo final para revisarla a mano; asi no gira para siempre.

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
const PER_DEVICE = Number(process.env.CX_FB_PER_DEVICE || 0);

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

function loadState() {
  const s = readJson(STATE, {}) || {};
  if (!s.confirmed || typeof s.confirmed !== 'object') s.confirmed = {};
  if (!s.stuck || typeof s.stuck !== 'object') s.stuck = {};
  return s;
}

// Junta los Likes confirmados del log del puente desde `base`.
// Formato de linea: "Cuenta 3/5 Nombre [2/7]: Like aplicada|ya tenia ..."
// El indice [k/M] se traduce a la URL del lote (k empieza en 0).
function collect(entries, base, batch, state) {
  for (const e of entries) {
    if (e.seq <= base) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (Like aplicada|ya ten)/i.exec(e.msg || '');
    if (!m) continue;
    const post = batch[Number(m[2]) - 1];
    if (!post) continue;
    const key = String(e.no || '') + '|' + m[1].trim();
    const arr = state.confirmed[post.url] || (state.confirmed[post.url] = []);
    if (!arr.includes(key)) arr.push(key);
  }
}

function count(state, url) {
  return (state.confirmed[url] || []).length;
}

// Equipos/cuentas que fallaron en la ultima pasada para la publicacion `k`:
// Like no verificado o error al aplicar (esas cuentas sí vale la pena repetir).
// Las omitidas por contraseña/sesión no entran: repetirlas no cambia nada.
function pendingFor(entries, base, k) {
  const out = {};
  for (const e of entries) {
    if (e.seq <= base) continue;
    const m = /Cuenta \d+\/\d+ (.+?) \[(\d+)\/(\d+)\]: (.+)$/.exec(e.msg || '');
    if (!m) continue;
    if (Number(m[2]) - 1 !== k) continue;
    const detail = m[4];
    if (!/Like no confirmada|No encontr|No se pudo aplicar|sin confirmar/i.test(detail)) continue;
    const key = String(e.no || '');
    if (!key) continue;
    if (!out[key]) out[key] = [];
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
  const cfg = {};
  for (const d of devs) {
    cfg[String(d.no)] = { platform: 'facebook', maxAccounts: PER_DEVICE };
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
  if (onlyByDevice) body.onlyAccountsByDevice = onlyByDevice;
  log('fb: lote de ' + posts.length + ' publicacion(es) en ' + ids.length + ' equipos');
  return submit(body);
}

async function logEntries() {
  try {
    const j = await apiGet('/api/log?since=0');
    return j.entries || [];
  } catch (e) { return []; }
}

async function currentSeq() {
  try {
    const j = await apiGet('/api/log?since=0');
    const e = j.entries || [];
    return e.length ? e[e.length - 1].seq : 0;
  } catch (e) { return 0; }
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

(async () => {
  log('--- FB runner listo (meta ' + GOAL + ', equipos ' +
    (process.env.CX_FB_DEVICES || '21-40') + ', cola: ' + QUEUE + ')');
  for (;;) {
    try {
      const posts = readPosts();
      const state = loadState();
      const pending = posts.filter(p => count(state, p.url) < GOAL);
      if (!pending.length) { await sleep(30000); continue; }

      if (!(await waitIdle(8 * 3600 * 1000, 'fb'))) continue;

      // Pase principal con todas las publicaciones pendientes de la cola.
      const batch = pending.slice(0, 20);
      const startCount = {};
      for (const p of batch) startCount[p.url] = count(state, p.url);
      const base = await currentSeq();
      if (!(await pass(batch))) continue;
      if (!(await waitIdle(6 * 3600 * 1000, 'fb principal'))) continue;
      let entries = await logEntries();
      collect(entries, base, batch, state);
      writeJsonAtomic(STATE, state);

      for (let k = 0; k < batch.length; k++) {
        log('fb: post ' + (k + 1) + ' confirmados=' + count(state, batch[k].url) +
          ' ' + batch[k].url);
      }

      // Reintentos por publicacion hasta llegar a la meta.
      for (let round = 1; round <= MAX_ROUNDS; round++) {
        const need = [];
        for (let k = 0; k < batch.length; k++) {
          if (count(state, batch[k].url) < GOAL) need.push(k);
        }
        if (!need.length) break;

        let tried = 0;
        for (const k of need) {
          const pend = pendingFor(entries, base, k);
          const keys = Object.keys(pend);
          if (!keys.length) continue;
          tried++;
          log('fb: reintento post ' + (k + 1) + ' en ' + keys.length + ' equipo(s)');
          if (!(await pass([batch[k]], pend))) continue;
          if (!(await waitIdle(4 * 3600 * 1000, 'fb retry'))) continue;
          entries = await logEntries();
          collect(entries, base, batch, state);
          writeJsonAtomic(STATE, state);
          log('fb: post ' + (k + 1) + ' confirmados tras reintento=' +
            count(state, batch[k].url));
        }
        if (!tried) break;
      }

      // Clasificacion final del lote.
      const doneUrls = [];
      const exhausted = [];
      const retry = [];
      for (const p of batch) {
        const n = count(state, p.url);
        log('fb: FINAL post=' + n + ' ' + p.url);
        if (n >= GOAL) doneUrls.push(p.url);
        else retry.push(p);
      }

      // Se mueve a fb-stuck.json cuando ya no hay cuentas nuevas posibles
      // (todas dieron Like o piden contrasena) o cuando el lote no avanzo.
      for (const p of retry) {
        const anyPending = Object.keys(pendingFor(entries, base, batch.indexOf(p))).length > 0;
        const grew = count(state, p.url) > (startCount[p.url] || 0);
        if (!anyPending || !grew) exhausted.push(p);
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
})().catch(e => { log('fb: ERROR FATAL ' + e.message); process.exit(1); });
