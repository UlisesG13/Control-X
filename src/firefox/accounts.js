'use strict';

// Firefox: pestanas, deteccion de suspension/login y cambio de cuenta.

const {
  ffAdb, ffDump, ffDumpNoPromo, ffNodes, ffAttr, ffText, ffDesc, ffBounds,
  ffCenter, ffFindNode, ffTap, ffKey, ffNavigate, ffIsLoginWall, ffDismissSystemDialog
} = require('./ui');
const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped, skipError } = require('../core/errors');
const { classifySuspension } = require('../core/suspension');
const { ACCOUNTS_URL } = require('../core/config');
const { state } = require('../core/state');
async function ffTabCount(deviceId) {
  try {
    let xml = await ffDumpNoPromo(deviceId, 'tabcount');
    const trayOpen = ffNodes(xml).some(n => /^Cerrar pesta(?:ñ|n)a /i.test(ffDesc(n))) ||
      /Pesta(?:ñ|n)as abiertas:/i.test(xml);
    if (trayOpen) {
      await ffKey(deviceId, 4);
      await sleep(900);
      xml = await ffDump(deviceId, 'tabcount2');
    }
    const nodes = ffNodes(xml);
    const toolbar = nodes.find(n => /Pesta(?:ñ|n)as no privadas abiertas:\s*\d+/i.test(ffDesc(n)));
    if (!toolbar) return null;
    const m = (ffDesc(toolbar) || '').match(/abiertas:\s*(\d+)/i);
    return m ? Number(m[1]) : null;
  } catch (e) {
    return null;
  }
}

// Cierra pestañas de X sobrantes desde la bandeja, dejando una.
// Se cierra de una en una: el menú "Cerrar todas" es una ventana emergente
// que uiautomator no captura de forma fiable.
async function ffCloseExtraTabs(deviceId, onProgress) {
  const before = await ffTabCount(deviceId);
  if (before === null) return { before: null, after: null, closed: 0, ok: false };
  if (before <= 1) return { before, after: before, closed: 0, ok: true };

  // El aviso de "cierre automático" puede tapar la bandeja antes de abrirla.
  try {
    const pre = await ffDump(deviceId, 'closetabs0');
    const preDismiss = ffFindNode(pre, n => ffDesc(n) === 'Descartar' || ffText(n) === 'Descartar');
    if (preDismiss) {
      const pc = ffCenter(preDismiss);
      if (pc) { await ffTap(deviceId, pc.x, pc.y); await sleep(700); }
    }
  } catch (e) { /* seguimos: si no se puede, el bucle lo reportará */ }

  let closed = 0;
  let prev = before;

  for (let round = 0; round < 8 && prev > 1; round++) {
    if (state.stop) break;
    let xml = await ffDump(deviceId, 'closetabs');
    let counter = ffFindNode(xml, n => (ffAttr(n, 'resource-id') || '') === 'ADDRESSBAR_TABS_COUNTER');
    if (counter) {
      const c = ffCenter(counter);
      if (c) { await ffTap(deviceId, c.x, c.y); await sleep(1200); }
    }

    let tapsThisRound = 0;
    for (let i = 0; i < 80; i++) {
      if (state.stop) break;
      xml = await ffDump(deviceId, 'closetabs2');
      // El aviso de "cierre automático" puede tapar la bandeja: se descarta.
      const dismiss = ffFindNode(xml, n => ffDesc(n) === 'Descartar' || ffText(n) === 'Descartar');
      if (dismiss) {
        const dc = ffCenter(dismiss);
        if (dc) { await ffTap(deviceId, dc.x, dc.y); await sleep(500); }
        xml = await ffDump(deviceId, 'closetabs2b');
      }
      // Solo pestañas de X: título "… / X" o una URL de x.com.
      // Así no se cierran pestañas de otros sitios del usuario.
      const closers = ffNodes(xml)
        .filter(n => /^Cerrar pesta(?:ñ|n)a .*(?:\/ X|x\.com)/i.test(ffDesc(n)));
      if (!closers.length) break;
      // Conservador: si solo queda una pestaña X visible, no cerrarla.
      if (closers.length === 1 && tapsThisRound > 0) break;
      const c = ffCenter(closers[0]);
      if (!c) break;
      await ffTap(deviceId, c.x, c.y);
      closed++;
      tapsThisRound++;
      if (onProgress && closed % 10 === 0) onProgress(`Cerrando pestañas Firefox… (${closed})`);
      await sleep(650);
    }

    // Cerrar la bandeja solo si sigue abierta (evita un Back de más).
    const check = await ffDump(deviceId, 'closetabs3');
    const trayOpen = ffNodes(check).some(n => /^Cerrar pesta(?:ñ|n)a /i.test(ffDesc(n))) ||
      /Pesta(?:ñ|n)as abiertas:/i.test(check);
    if (trayOpen) { await ffKey(deviceId, 4); await sleep(900); }

    const after = await ffTabCount(deviceId);
    if (after === null || after <= 1) return { before, after, closed, ok: after !== null && after <= 1 };
    if (after >= prev) return { before, after, closed, ok: false };
    prev = after;
  }

  const after = await ffTabCount(deviceId);
  return { before, after, closed, ok: after !== null && after <= 1 };
}

function ffSuspensionFromXml(xml) {
  const text = ffNodes(xml)
    .map(n => (ffAttr(n, 'text') || '') + ' ' + (ffAttr(n, 'content-desc') || ''))
    .join(' ');
  return classifySuspension(text);
}

// La sesión de X en Firefox puede haberse cerrado: pantalla de login.
async function ffCheckSuspension(deviceId, tag) {
  const xml = await ffDump(deviceId, tag || 'sus');
  return ffSuspensionFromXml(xml);
}

// La lista de cuentas ya visible no necesita recargarse: cada recarga es
// un punto de fallo y hace más lento el cambio de cuenta.
function ffAccountsPage(xml) {
  return /Accounts \/ X/i.test(xml) ||
    !!ffFindNode(xml, n => /^Switch to @[A-Za-z0-9_]+$/.test(ffText(n)));
}

async function ffEnsureAccounts(deviceId, tag) {
  let xml = null;
  try { xml = await ffDumpNoPromo(deviceId, tag || 'accpre'); } catch (e) { /* navegar */ }
  if (xml && ffAccountsPage(xml)) return;
  try {
    await ffNavigate(deviceId, ACCOUNTS_URL);
  } catch (e) {
    // Si la barra falló pero la pantalla ya muestra la lista, se continúa.
    const again = await ffDumpNoPromo(deviceId, 'accfallback').catch(() => '');
    if (!ffAccountsPage(again)) throw e;
  }
}

function ffParseAccountsXml(xml) {
  const nodes = ffNodes(xml);
  const switches = nodes.filter(n => /^Switch to @[A-Za-z0-9_]+$/.test(ffText(n)));
  const firstSwitchY = switches.length
    ? Math.min(...switches.map(n => (ffBounds(n) || {}).y1 || Infinity))
    : Infinity;
  const currentRow = nodes.find(n => {
    const b = ffBounds(n);
    const t = ffText(n);
    return b && b.y1 < firstSwitchY && b.y2 - b.y1 > 100 &&
      /@[A-Za-z0-9_]+/.test(t) && !/^Switch to/.test(t);
  });
  if (!switches.length && !currentRow) return null;
  const handles = [];
  let current = null;
  if (currentRow) {
    const m = (ffText(currentRow) || '').match(/@([A-Za-z0-9_]+)/);
    if (m) current = m[1];
  }
  for (const s of switches) {
    const m = (ffText(s) || '').match(/@([A-Za-z0-9_]+)/);
    if (m && !handles.includes(m[1])) handles.push(m[1]);
  }
  if (current) handles.unshift(current);
  return { current, handles, switches };
}

// Lee la pagina de cuentas: la actual (sin boton Switch) va primera.
async function ffAccounts(deviceId) {
  await ffEnsureAccounts(deviceId, 'accpre');
  let last = null;
  for (let i = 0; i < 15; i++) {
    throwIfStopped();
    if (i > 0) await sleepStop(Math.min(2500, 700 + i * 200));
    let xml;
    try { xml = await ffDumpNoPromo(deviceId, 'acc'); } catch (e) { last = e; continue; }
    const parsed = ffParseAccountsXml(xml);
    if (parsed) return parsed;
  }

  // Reintento completo: recargar la página de cuentas una vez.
  try {
    await ffNavigate(deviceId, ACCOUNTS_URL);
    await sleep(2500);
    const xml = await ffDumpNoPromo(deviceId, 'acc-retry');
    const parsed = ffParseAccountsXml(xml);
    if (parsed) return parsed;
  } catch (e) { last = e; }

  try {
    if (ffIsLoginWall(await ffDumpNoPromo(deviceId, 'accwall'))) throw skipError('session');
  } catch (e) { if (e && e.skip) throw e; }
  throw new Error('No cargó la lista de cuentas de X en Firefox' + (last ? ' (' + last.message + ')' : ''));
}

async function ffSwitchTo(deviceId, handle) {
  await ffEnsureAccounts(deviceId, 'swpre');
  let row = null;
  // Sondeo corto con scroll: la cuenta puede estar debajo del pliegue.
  for (let i = 0; i < 12 && !row; i++) {
    throwIfStopped();
    if (i > 0) await sleepStop(800 + Math.min(1200, i * 100));
    const xml = await ffDumpNoPromo(deviceId, 'sw');
    row = ffFindNode(xml, n => ffText(n) === 'Switch to @' + handle);
    if (!row) {
      const cur = ffNodes(xml).find(n => {
        const b = ffBounds(n);
        const t = ffText(n);
        return b && b.y1 < 700 && b.y2 - b.y1 > 100 &&
          new RegExp('@' + handle + '\\b').test(t) && !/^Switch to/.test(t);
      });
      if (cur) return { already: true, current: handle };
      if (i % 3 === 2) {
        await ffAdb(deviceId, ['shell', 'input', 'swipe', '540', '1500', '540', '800', '450']);
        await sleep(400);
      }
    }
  }
  if (!row) {
    try {
      if (ffIsLoginWall(await ffDumpNoPromo(deviceId, 'swwall'))) throw skipError('session');
    } catch (e) { if (e && e.skip) throw e; }
    throw new Error('No encontré @' + handle + ' en la lista de cuentas');
  }

  const c = ffCenter(row);
  await ffTap(deviceId, c.x, c.y);
  await sleep(6500);
  await ffDismissSystemDialog(deviceId);
  await sleep(1000);

  // Verificar por la propia pagina de cuentas (la actual va primera).
  for (let i = 0; i < 2; i++) {
    const list = await ffAccounts(deviceId);
    if (list.current === handle) return { already: false, current: list.current };
    await sleep(3000);
  }
  throw new Error('El cambio a @' + handle + ' no se aplicó');
}

// Abre el perfil, baja una pagina y toca la fecha del primer post NO fijado.

module.exports = {
  ffTabCount, ffCloseExtraTabs, ffSuspensionFromXml, ffCheckSuspension,
  ffAccounts, ffSwitchTo
};

