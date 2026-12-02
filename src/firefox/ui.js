'use strict';

// Firefox: interfaz de accesibilidad (dumps, nodos, taps, teclado y navegacion).

const { adb } = require('../core/adb');
const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped, skipError } = require('../core/errors');
const { FIREFOX_ACTIVITY } = require('../core/config');
function ffAdb(deviceId, args, timeout = 45000) {
  return adb(['-s', deviceId, ...args], { encoding: 'utf8', timeout }).then(r => r.stdout.trim());
}

let ffSeq = 0;

async function ffDump(deviceId, tag, compressed = false) {
  const name = `ffx_${tag}_${++ffSeq}.xml`;
  let lastErr = null;
  for (let i = 0; i < 3; i++) {
    try {
      const args = ['shell', 'uiautomator', 'dump'];
      if (compressed || i >= 1) args.push('--compressed');
      args.push('/sdcard/' + name);
      await ffAdb(deviceId, args);
      const xml = await ffAdb(deviceId, ['shell', 'cat', '/sdcard/' + name]);
      if (xml && xml.includes('<hierarchy')) return xml;
    } catch (e) { lastErr = e; }
    await sleep(900);
  }
  throw new Error('No pude leer la pantalla de Firefox' + (lastErr ? ' (' + lastErr.message + ')' : ''));
}

function ffNodes(xml) {
  return [...xml.matchAll(/<node[^>]*>/g)].map(m => m[0]);
}

function ffAttr(node, name) {
  const m = node.match(new RegExp(name + '="([^"]*)"'));
  return m ? m[1] : null;
}

function ffBounds(node) {
  const m = (ffAttr(node, 'bounds') || '').match(/\[(\d+),(\d+)\]\[(\d+),(\d+)\]/);
  return m ? { x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] } : null;
}

function ffCenter(node) {
  const b = ffBounds(node);
  return b ? { x: Math.round((b.x1 + b.x2) / 2), y: Math.round((b.y1 + b.y2) / 2) } : null;
}

function ffInside(b, c) {
  return !!(b && c && c.x >= b.x1 && c.x <= b.x2 && c.y >= b.y1 && c.y <= b.y2);
}

const ffText = node => (ffAttr(node, 'text') || '').trim();
const ffDesc = node => (ffAttr(node, 'content-desc') || '').trim();
const ffIsPinned = t => /^(Pinned|Fijado)/i.test(t || '');

function ffFindNode(xml, pred) {
  for (const n of ffNodes(xml)) if (pred(n)) return n;
  return null;
}

const FF_TIME_TEXT = /^(\d+\s*(s|m|h|d|min|sem)|\d{1,2}:\d{2}|(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\s+\d{1,2}|\d{1,2}\s+(ene|feb|mar|abr|may|jun|jul|ago|sep|oct|nov|dic)|\d{1,2}\/\d{1,2}\/\d{2,4})$/i;
const FF_TIME_DESC = /(ago|hour|minute|day|week|hace|hora|minuto|d[ií]a|semana)/i;

function ffFindTimestamp(xml, postBounds) {
  for (const n of ffNodes(xml)) {
    if (ffAttr(n, 'clickable') !== 'true') continue;
    const t = ffText(n);
    const d = ffDesc(n);
    if (!t && !d) continue;
    const c = ffCenter(n);
    if (!ffInside(postBounds, c)) continue;
    if (FF_TIME_TEXT.test(t) || FF_TIME_DESC.test(d)) return n;
  }
  return null;
}

function ffFindLike(xml) {
  return ffFindNode(xml, n => /Likes?\.\s*(Like|Liked)/.test(ffAttr(n, 'text') || ''));
}

function ffPageUrl(xml) {
  const n = ffFindNode(xml, x => (ffAttr(x, 'resource-id') || '') === 'ADDRESSBAR_URL_BOX');
  const d = n ? ffDesc(n) : '';
  const m = d.match(/(x\.com\/[^\s]+)/i);
  return m ? m[1].replace(/[.,;]+$/, '') : null;
}

// La barra cambia de resource-id al enfocarse:
//   ADDRESSBAR_URL_BOX -> ADDRESSBAR_SEARCH_BOX (EditText)
// Se aceptan ambos, y también "url_bar" en otras versiones.
function ffFindUrlBox(xml) {
  return ffFindNode(xml, n => {
    const id = ffAttr(n, 'resource-id') || '';
    return id.includes('ADDRESSBAR_URL_BOX') || id.includes('url_bar');
  }) || ffFindNode(xml, n => (ffAttr(n, 'resource-id') || '').includes('ADDRESSBAR_SEARCH_BOX'));
}

// Toca la barra hasta que el árbol confirme que tiene el foco. Sin esto, el
// texto puede acabar en el buscador de la página (x.com/explore) y repetirse.
async function ffDismissSystemDialog(deviceId, xml) {
  const x = xml || await ffDumpNoPromo(deviceId, 'sysdlg');
  const dialog = /sms_short_code_confirm|desea enviar un mensaje|enviar un mensaje a|no responde|isn't responding|denegar|deny|permitir|allow/i.test(x);
  if (!dialog) return false;
  const cancel = ffFindNode(x, n =>
    /^(Cancelar|Cancel|Denegar|Deny|Cerrar|Close|No)$/i.test((ffText(n) || ffDesc(n)).trim()));
  if (cancel) {
    const c = ffCenter(cancel);
    if (c) { await ffTap(deviceId, c.x, c.y); await sleep(900); return true; }
  }
  await ffKey(deviceId, 4);
  await sleep(900);
  return true;
}

async function ffFocusUrl(deviceId) {
  for (let i = 0; i < 5; i++) {
    throwIfStopped();
    let xml = await ffDumpNoPromo(deviceId, 'navfocus');
    let box = ffFindUrlBox(xml);
    if (!box) {
      // Un diálogo del sistema (SMS, permisos, ANR) tapa la barra.
      if (await ffDismissSystemDialog(deviceId, xml)) continue;
      await ffKey(deviceId, 4);
      await sleep(900);
      continue;
    }
    const c = ffCenter(box);
    if (!c) throw new Error('La barra de direcciones no tiene bounds');
    await ffTap(deviceId, c.x, c.y);
    await sleep(700);
    xml = await ffDumpNoPromo(deviceId, 'navfocus2');
    box = ffFindUrlBox(xml);
    if (box && ffAttr(box, 'focused') === 'true') return xml;
    await sleep(300);
  }
  throw new Error('No pude enfocar la barra de direcciones de Firefox');
}

// Vacía la barra y comprueba que quedó vacía antes de escribir.
async function ffClearUrl(deviceId) {
  for (let i = 0; i < 3; i++) {
    throwIfStopped();
    let xml = await ffDumpNoPromo(deviceId, 'navclear');
    const clear = ffFindNode(xml, n => /^(Limpiar|Borrar|Clear)$/i.test(ffDesc(n)));
    if (clear) {
      const c = ffCenter(clear);
      if (c) { await ffTap(deviceId, c.x, c.y); await sleep(400); }
    }
    xml = await ffDumpNoPromo(deviceId, 'navclear2');
    const box = ffFindUrlBox(xml);
    const raw = (ffAttr(box, 'text') || '').trim();
    const desc = (ffAttr(box, 'content-desc') || '').trim();
    // El placeholder "Buscar o ingresar dirección" va en content-desc:
    // no debe confundirse con una barra vacía si text aún tiene la URL.
    const placeholder = !raw && /buscar|search|ingresar|direcci/i.test(desc);
    if (!raw || placeholder) return;
    // Sin botón "Limpiar": mover al final y borrar.
    await ffAdb(deviceId, ['shell', 'input', 'keyevent', '123']);
    for (let k = 0; k < 60; k++) {
      await ffAdb(deviceId, ['shell', 'input', 'keyevent', '67']);
      await sleep(30);
    }
  }
  throw new Error('No pude vaciar la barra de direcciones de Firefox');
}

function ffBarContains(xml, needle) {
  const n = ffFindNode(xml, x => {
    const id = ffAttr(x, 'resource-id') || '';
    return id.includes('ADDRESSBAR_URL_BOX') || id.includes('ADDRESSBAR_SEARCH_BOX') ||
      id.includes('url_bar');
  });
  if (!n) return false;
  const hay = ((ffAttr(n, 'content-desc') || '') + ' ' + (ffAttr(n, 'text') || '')).toLowerCase();
  return hay.includes(String(needle).toLowerCase());
}

// `adb shell input text` pierde caracteres si se envía la URL de golpe.
// Se escribe carácter a carácter con una pausa corta: es más lento pero fiable.
async function ffTypeText(deviceId, text, opts) {
  const s = String(text);
  const charByChar = !!(opts && opts.charByChar);
  if (!charByChar) {
    // Un solo envio: en la mayoria de los equipos entra completo y ahorra
    // ~20-25 s por navegacion. La verificacion de la barra en ffNavigate
    // decide si hay que repetir; el reintento ya va caracter por caracter.
    await ffAdb(deviceId, ['shell', 'input', 'text', s]);
    await sleep(300);
    return;
  }
  // Un caracter por llamada: los bloques de 8 perdian caracteres y dejaban
  // URLs corruptas (x.com/usuario/ta... -> "Not found"). Es el modo lento
  // pero fiable, solo para reintentos.
  for (let i = 0; i < s.length; i++) {
    throwIfStopped();
    await ffAdb(deviceId, ['shell', 'input', 'text', s[i]]);
    await sleep(200);
  }
}

// Firefox muestra avisos de primer arranque (traducciones, VPN, sincronización)
// que tapan la barra de direcciones y el árbol de accesibilidad. Se cierran
// solos cuando aparecen, para no depender de preparar cada móvil a mano.
function ffPromoClose(xml) {
  const nodes = ffNodes(xml);
  const all = nodes.map(n => (ffText(n) || '') + ' ' + (ffDesc(n) || '')).join(' ');
  const promo =
    /Prueba traducciones privadas|Traducir de/i.test(all) ? 'traducciones' :
    /Prueba la VPN integrada/i.test(all) ? 'vpn' :
    /Empezar a sincronizar|Contin(?:ú|u)a al instante/i.test(all) ? 'sync' : null;
  if (!promo) return null;

  // "Ahora no" cierra traducciones y VPN; la X cierra la promo de sincronización.
  let n = nodes.find(x => (ffText(x) || '') === 'Ahora no');
  if (!n) n = nodes.find(x => /^Cerrar hoja/.test(ffDesc(x)));
  if (!n) n = nodes.find(x => ffDesc(x) === 'Cerrar' && ffAttr(x, 'clickable') === 'true');
  return n ? { node: n, promo } : null;
}

async function ffDumpNoPromo(deviceId, tag) {
  let xml = await ffDump(deviceId, tag);
  for (let i = 0; i < 3; i++) {
    const p = ffPromoClose(xml);
    if (!p) break;
    const c = ffCenter(p.node);
    if (!c) break;
    await ffTap(deviceId, c.x, c.y);
    await sleep(1000);
    xml = await ffDump(deviceId, tag + 'c');
  }
  return xml;
}

// En frío Firefox tarda en pintar la barra; se espera en vez de fallar al primer dump.
async function ffWaitForBar(deviceId, timeoutMs) {
  const end = Date.now() + (timeoutMs || 15000);
  let lastErr = null;
  while (Date.now() < end) {
    throwIfStopped();
    let xml;
    try {
      xml = await ffDumpNoPromo(deviceId, 'waitbar');
    } catch (e) {
      lastErr = e;
      await sleep(800);
      continue;
    }
    if (ffFindUrlBox(xml)) return true;
    if (await ffDismissSystemDialog(deviceId, xml)) continue;
    await sleep(800);
  }
  if (lastErr) throw lastErr;
  return false;
}

// Navega SIEMPRE en la pestaña actual: barra de direcciones + ENTER.
// Prohibido am start -a android.intent.action.VIEW para navegar.
async function ffNavigate(deviceId, url) {
  throwIfStopped();
  const needle = String(url).replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const typed = needle; // x.com/<handle>, sin https://
  // En posts largos la barra puede truncar la URL; basta con verificar el handle.
  const postMatch = needle.match(/^x\.com\/([A-Za-z0-9_]+)\/status\//i);
  const check = postMatch ? `x.com/${postMatch[1]}` : needle;
  await ffBringFront(deviceId);
  await sleepStop(700);
  if (!(await ffWaitForBar(deviceId, 15000))) {
    // Puede estar en pantalla completa: salir, volver a Firefox y reintentar.
    await ffKey(deviceId, 4);
    await sleep(1000);
    await ffBringFront(deviceId);
    await sleep(1200);
    if (!(await ffWaitForBar(deviceId, 15000))) {
      throw new Error('No encontré la barra de direcciones de Firefox');
    }
  }

  // Hasta 3 intentos: si `input text` pierde un carácter, la barra no coincide
  // y se limpia + reescribe en lugar de navegar a una URL rota.
  for (let attempt = 1; attempt <= 3; attempt++) {
    let xml = null;
    await ffFocusUrl(deviceId);
    await ffClearUrl(deviceId);
    await ffFocusUrl(deviceId); // el borrado puede quitar el foco

    await ffTypeText(deviceId, typed, { charByChar: attempt > 1 });
    await sleepStop(400);

    // Antes de pulsar ENTER: si la barra no tiene el texto esperado, no se
    // navega. Así no se acaba en una búsqueda de Google o en x.com/explore.
    const pre = await ffDumpNoPromo(deviceId, 'navpre');
    if (!ffBarContains(pre, check)) {
      const b = ffFindUrlBox(pre);
      const t = b ? ((ffAttr(b, 'text') || '') + ' ' + (ffAttr(b, 'content-desc') || '')).trim() : '(sin barra)';
      console.warn(`URL mal escrita, se reintenta: "${t}"`);
      continue;
    }

    await ffKey(deviceId, 66); // ENTER
    await sleepStop(3500);

    // Verificación: la barra debe contener el handle/URL pedidos.
    for (let i = 0; i < 3; i++) {
      throwIfStopped();
      try {
        xml = await ffDumpNoPromo(deviceId, 'navok');
        // X redirige a la pantalla de login si la sesión está cerrada.
        if (ffIsLoginWall(xml)) throw skipError('session');
        if (ffBarContains(xml, check)) {
          // La barra puede contener el handle y la página ser un 404 por un
          // carácter perdido al escribir. Se comprueba el contenido.
          if (!/Not found|doesn't exist|Something went wrong|Hmm\.\.\.|no existe/i.test(xml)) {
            return { url: needle, verified: true, attempt };
          }
        }
      } catch (e) { if (e && e.skip) throw e; /* reintentar */ }
      await sleepStop(1200);
    }
    await sleep(500);
  }
  // Último recurso: si la pantalla ya es la lista de cuentas, la navegación
  // se da por buena aunque la barra no exponga el texto.
  try {
    const lastXml = await ffDumpNoPromo(deviceId, 'navfinal');
    if (/account\/switch/i.test(needle) && /Accounts \/ X/i.test(lastXml) && /Switch to @/.test(lastXml)) {
      return { url: needle, verified: true, attempt: 3, fallback: true };
    }
    if (ffBarContains(lastXml, check)) {
      return { url: needle, verified: true, attempt: 3, fallback: true };
    }
  } catch (e) { /* se informa el error original */ }
  throw new Error('No pude verificar la navegación a ' + typed + ' tras 3 intentos');
}

async function ffBringFront(deviceId) {
  return ffAdb(deviceId, ['shell', 'am', 'start', '-n', FIREFOX_ACTIVITY]);
}

async function ffTap(deviceId, x, y) {
  return ffAdb(deviceId, ['shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
}

async function ffKey(deviceId, code) {
  return ffAdb(deviceId, ['shell', 'input', 'keyevent', String(code)]);
}

// ------------------------------------------------- pestañas y suspensión (Firefox)

// El toolbar muestra "Pestañas no privadas abiertas: N".
// Si la bandeja está abierta, se cierra primero para medir siempre lo mismo.
// Si no se puede leer, se devuelve null (NO CONFIRMADO).

function ffIsLoginWall(xml) {
  const t = String(xml || '').toLowerCase();
  return /descubre qu[eé] est[aá] pasando|continuar con el tel[eé]fono|correo electr[oó]nico o nombre de usuario|iniciar sesi[oó]n|log in|sign in|i\/jf\/onboarding|i\/flow\/login|flow\/login/.test(t);
}

module.exports = {
  ffAdb, ffDump, ffNodes, ffAttr, ffBounds, ffCenter, ffInside, ffText, ffDesc,
  ffIsPinned, ffFindNode, ffFindTimestamp, ffFindLike, ffPageUrl, ffFindUrlBox,
  ffFocusUrl, ffClearUrl, ffBarContains, ffTypeText, ffPromoClose, ffDumpNoPromo,
  ffWaitForBar, ffNavigate, ffBringFront, ffTap, ffKey, ffIsLoginWall, ffDismissSystemDialog
};
