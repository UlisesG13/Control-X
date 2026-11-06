'use strict';

// CDP de Brave: conexion, pestanas y arranque en frio.

const { sleep } = require('../core/util');
const { throwIfStopped } = require('../core/errors');
const { adb, adbText } = require('../core/adb');
const { X_URL, BRAVE_PKG, BRAVE_ACTIVITY } = require('../core/config');
class Cdp {
  constructor(port) {
    this.port = port;
    this.ws = null;
    this.seq = 0;
    this.pending = new Map();
  }

  async open(timeout = 4000) {
    const ws = new WebSocket(`ws://127.0.0.1:${this.port}/devtools/browser`);
    await new Promise((resolve, reject) => {
      const t = setTimeout(() => { try { ws.close(); } catch (e) {} reject(new Error('CDP no responde')); }, timeout);
      ws.addEventListener('open', () => { clearTimeout(t); resolve(); }, { once: true });
      ws.addEventListener('error', () => { clearTimeout(t); reject(new Error('CDP no disponible')); }, { once: true });
    });

    this.ws = ws;
    ws.addEventListener('message', ev => {
      let m;
      try { m = JSON.parse(String(ev.data)); } catch (e) { return; }
      if (!m.id || !this.pending.has(m.id)) return;
      const p = this.pending.get(m.id);
      this.pending.delete(m.id);
      clearTimeout(p.timer);
      if (m.error) p.reject(new Error(m.error.message || 'CDP error'));
      else p.resolve(m.result);
    });
    ws.addEventListener('close', () => {
      for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('CDP cerrado')); }
      this.pending.clear();
    });
  }

  send(method, params = {}, sessionId = null, timeout = 20000) {
    const id = ++this.seq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Timeout CDP: ' + method));
      }, timeout);
      this.pending.set(id, { resolve, reject, timer });
      const msg = { id, method, params };
      if (sessionId) msg.sessionId = sessionId;
      this.ws.send(JSON.stringify(msg));
    });
  }

  async evaluate(sessionId, expression, timeout = 20000) {
    const r = await this.send('Runtime.evaluate', {
      expression, returnByValue: true, awaitPromise: true
    }, sessionId, timeout);
    if (r.exceptionDetails) {
      const d = r.exceptionDetails;
      throw new Error('JS: ' + (d.exception && d.exception.description ? d.exception.description.split('\n')[0] : d.text));
    }
    return r.result ? r.result.value : undefined;
  }

  close() { try { this.ws.close(); } catch (e) {} }
}

function isXUrl(url) {
  try {
    const u = new URL(url);
    return /(^|\.)x\.com$/i.test(u.hostname);
  } catch (e) { return false; }
}

async function attachTo(cdp, targetId) {
  let lastErr = null;
  for (let i = 0; i < 12; i++) {
    try {
      const att = await cdp.send('Target.attachToTarget', { targetId, flatten: true });
      return att.sessionId;
    } catch (e) { lastErr = e; await sleep(500); }
  }
  throw new Error('No pude adjuntar la pestaña de X' + (lastErr ? ' (' + lastErr.message + ')' : ''));
}

// Devuelve una pestaña de X ya adjunta. Si no hay ninguna, la crea por CDP
// (evita los intents VIEW, que en algunos móviles abren la PWA de X sin DevTools).
// Devuelve la lista de targets reintentando el arranque en frío de Brave.
// Centraliza Target.getTargets: en frío responde "Could not find TabModelList"
// hasta que el modelo de pestañas está listo. Si tras la espera sigue sin
// pestañas, se abre x.com por intent y se vuelve a intentar.
async function getTargetsRetry(cdp, deviceId, opts) {
  const tries = (opts && opts.tries) || 20;
  const gap = (opts && opts.gap) || 1500;
  let lastErr = null;
  for (let i = 0; i < tries; i++) {
    throwIfStopped();
    try {
      return await cdp.send('Target.getTargets');
    } catch (e) {
      lastErr = e;
      if (!/TabModelList/i.test(e.message)) throw e;
      await sleep(gap);
    }
  }
  if (deviceId) {
    try {
      await adb(['-s', deviceId, 'shell', 'am', 'start', '-a', 'android.intent.action.VIEW',
        '-d', X_URL, '-p', BRAVE_PKG]);
    } catch (e) { /* seguimos */ }
    for (let i = 0; i < 10; i++) {
      await sleep(gap);
      try {
        return await cdp.send('Target.getTargets');
      } catch (e) {
        lastErr = e;
        if (!/TabModelList/i.test(e.message)) throw e;
      }
    }
  }
  throw new Error('Brave no expuso pestañas' + (lastErr ? ' (' + lastErr.message + ')' : ''));
}

async function ensureXPage(cdp, deviceId) {
  const r = await getTargetsRetry(cdp, deviceId);
  const pages = r.targetInfos.filter(t => t.type === 'page');
  const xpages = pages.filter(t => isXUrl(t.url));

  // 1) la pestaña visible de X
  for (const t of xpages) {
    try {
      const sid = await attachTo(cdp, t.targetId);
      const vis = await cdp.evaluate(sid, 'document.visibilityState');
      if (vis === 'visible') return { targetId: t.targetId, sessionId: sid, created: false };
    } catch (e) { /* siguiente */ }
  }

  // 2) cualquier pestaña de X, activándola
  if (xpages.length) {
    const t = xpages[xpages.length - 1];
    try { await cdp.send('Target.activateTarget', { targetId: t.targetId }); } catch (e) {}
    const sid = await attachTo(cdp, t.targetId);
    return { targetId: t.targetId, sessionId: sid, created: false };
  }

  // 3) crear una nueva
  const c = await cdp.send('Target.createTarget', { url: X_URL });
  const targetId = c.targetId;
  if (!targetId) throw new Error('Brave no pudo crear una pestaña');
  try { await cdp.send('Target.activateTarget', { targetId }); } catch (e) {}
  const sid = await attachTo(cdp, targetId);
  return { targetId, sessionId: sid, created: true };
}

// Conteo real de pestañas (type === 'page'), separando las de x.com.
async function countPages(cdp) {
  const r = await getTargetsRetry(cdp, null, { tries: 5, gap: 800 });
  const pages = r.targetInfos.filter(t => t.type === 'page');
  return {
    total: pages.length,
    x: pages.filter(t => isXUrl(t.url)).length,
    pages: pages.map(t => ({ targetId: t.targetId, url: t.url, title: t.title }))
  };
}

// Cierra las pestañas de x.com sobrantes y deja una (la del lote actual).
async function closeExtraTabsBrave(cdp, keepTargetId) {
  const r = await getTargetsRetry(cdp, null, { tries: 5, gap: 800 });
  const xpages = r.targetInfos.filter(t => t.type === 'page' && isXUrl(t.url));
  if (!xpages.length) return 0;
  const keep = xpages.some(t => t.targetId === keepTargetId)
    ? keepTargetId : xpages[0].targetId;
  let closed = 0;
  for (const t of xpages) {
    if (t.targetId === keep) continue;
    try {
      await cdp.send('Target.closeTarget', { targetId: t.targetId });
      closed++;
    } catch (e) { /* la pestaña ya no existe */ }
  }
  return closed;
}

// --------------------------------------------------------------- trabajo

async function bringBraveFront(deviceId) {
  const out = await adbText([
    '-s', deviceId, 'shell', 'am', 'start', '-n', BRAVE_ACTIVITY
  ]);
  return out;
}

module.exports = { Cdp, isXUrl, attachTo, getTargetsRetry, ensureXPage, countPages, closeExtraTabsBrave, bringBraveFront };

