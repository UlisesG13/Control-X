'use strict';

// Facebook: interfaz de accesibilidad (dumps, nodos, taps, gestos y app).

const { adb, adbText } = require('../core/adb');
const { sleep } = require('../core/util');

const FB_PKG = 'com.facebook.katana';
const FB_ACTIVITY = FB_PKG + '/.activity.FbMainTabActivity';

// ---------------------------------------------------------------- nodos XML
function decode(s) {
  return String(s || '')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#10;/g, '\n')
    .replace(/&#13;/g, '\r')
    .replace(/&amp;/g, '&');
}

function nodes(xml) {
  const out = [];
  const re = /<node\b[^>]*>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) out.push(m[0]);
  return out;
}

function attr(node, name) {
  const m = new RegExp('\\b' + name + '="([^"]*)"').exec(node);
  return m ? decode(m[1]) : '';
}

function bounds(node) {
  const m = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(node);
  if (!m) return null;
  return { x1: +m[1], y1: +m[2], x2: +m[3], y2: +m[4] };
}

function center(node) {
  const b = bounds(node);
  if (!b) return null;
  return { x: Math.round((b.x1 + b.x2) / 2), y: Math.round((b.y1 + b.y2) / 2) };
}

function text(node) { return attr(node, 'text').trim(); }
function desc(node) { return attr(node, 'content-desc').trim(); }
function label(node) { return (text(node) || desc(node)).trim(); }
function clickable(node) { return attr(node, 'clickable') === 'true'; }

function find(xml, pred) {
  for (const n of nodes(xml)) {
    try { if (pred(n)) return n; } catch (e) { /* siguiente */ }
  }
  return null;
}

function findAll(xml, pred) {
  return nodes(xml).filter(n => { try { return pred(n); } catch (e) { return false; } });
}

function texts(xml) {
  return nodes(xml)
    .map(n => label(n))
    .filter(Boolean);
}

// ---------------------------------------------------------------- acciones
async function tap(deviceId, x, y) {
  await adbText(['-s', deviceId, 'shell', 'input', 'tap', String(Math.round(x)), String(Math.round(y))]);
}

async function tapNode(deviceId, node) {
  const c = center(node);
  if (!c) throw new Error('Nodo sin coordenadas');
  await tap(deviceId, c.x, c.y);
}

async function longPress(deviceId, x, y, ms = 900) {
  await adbText(['-s', deviceId, 'shell', 'input', 'swipe',
    String(Math.round(x)), String(Math.round(y)),
    String(Math.round(x)), String(Math.round(y)), String(ms)]);
}

async function longPressNode(deviceId, node, ms = 900) {
  const c = center(node);
  if (!c) throw new Error('Nodo sin coordenadas');
  await longPress(deviceId, c.x, c.y, ms);
}

async function back(deviceId) {
  await adbText(['-s', deviceId, 'shell', 'input', 'keyevent', '4']);
}

async function keyevent(deviceId, code) {
  await adbText(['-s', deviceId, 'shell', 'input', 'keyevent', String(code)]);
}

async function swipe(deviceId, x1, y1, x2, y2, ms = 350) {
  await adbText(['-s', deviceId, 'shell', 'input', 'swipe',
    String(Math.round(x1)), String(Math.round(y1)),
    String(Math.round(x2)), String(Math.round(y2)), String(ms)]);
}

async function screenSize(deviceId) {
  let w = 1080;
  let h = 2220;
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'wm', 'size']);
    // Preferir "Override size" (resolución efectiva) sobre "Physical size".
    const override = /Override size:\s*(\d+)x(\d+)/i.exec(out);
    const physical = /Physical size:\s*(\d+)x(\d+)/i.exec(out);
    const m = override || physical || /(\d+)x(\d+)/.exec(out);
    if (m) { w = Number(m[1]); h = Number(m[2]); }
  } catch (e) { /* por defecto */ }

  // La app rota a horizontal en videos/fotos: usar la orientación actual.
  let rotation = 0;
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'input']);
    const m = /SurfaceOrientation:\s*(\d)/.exec(out);
    if (m) rotation = Number(m[1]);
  } catch (e) { /* sin rotación */ }
  if (!rotation) {
    try {
      const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'window']);
      const m = /mRotation=(\d)/.exec(out);
      if (m) rotation = Number(m[1]);
    } catch (e) { /* sin rotación */ }
  }

  if (rotation % 2 === 1) return { w: h, h: w, rotation };
  return { w, h, rotation };
}

// ---------------------------------------------------------------- app
async function foreground(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'activity', 'activities']);
    const m = /mResumedActivity:.*?([\w.]+)\/([\w.$]+)/.exec(out);
    if (m) return { pkg: m[1], activity: m[2] };
  } catch (e) { /* sin datos */ }
  return { pkg: '', activity: '' };
}

async function isInstalled(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'pm', 'list', 'packages', FB_PKG]);
    return out.includes('package:' + FB_PKG);
  } catch (e) { return false; }
}

async function appVersion(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'package', FB_PKG]);
    const m = /versionName=([^\s]+)/.exec(out);
    return m ? m[1] : '';
  } catch (e) { return ''; }
}

async function wake(deviceId) {
  try {
    const power = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'power']);
    if (!/mWakefulness=Awake/.test(power)) {
      await keyevent(deviceId, 224); // despertar
      await sleep(500);
      await keyevent(deviceId, 82);  // desbloquear si no hay PIN
      await sleep(700);
    }
  } catch (e) { /* seguir */ }
  const size = await screenSize(deviceId);
  await swipe(deviceId, size.w / 2, size.h * 0.82, size.w / 2, size.h * 0.35, 220);
  await sleep(400);
}

async function bringFront(deviceId) {
  // Abrir directamente la actividad principal: en varios equipos monkey
  // abre LoginActivity aunque la sesión siga activa.
  await adbText(['-s', deviceId, 'shell', 'am', 'start', '-f', '0x10008000', '-n', FB_ACTIVITY]);
  await sleep(1200);
  let fg = await foreground(deviceId);
  if (fg.pkg !== FB_PKG) {
    await adbText(['-s', deviceId, 'shell', 'monkey', '-p', FB_PKG, '-c', 'android.intent.category.LAUNCHER', '1']);
  }
  // Esperar a que Facebook esté realmente al frente y el feed cargue.
  for (let i = 0; i < 10; i++) {
    await sleep(800);
    fg = await foreground(deviceId);
    if (fg.pkg === FB_PKG) break;
  }
  await sleep(1500);
}

async function forceStop(deviceId) {
  await adbText(['-s', deviceId, 'shell', 'am', 'force-stop', FB_PKG]);
  await sleep(600);
}

async function resetToFeed(deviceId) {
  await forceStop(deviceId);
  await wake(deviceId);
  await bringFront(deviceId);
  await sleep(1200);
}

async function launchUrl(deviceId, url) {
  const safe = String(url).replace(/'/g, "'\\''");
  await adbText(['-s', deviceId, 'shell', `am start -a android.intent.action.VIEW -d '${safe}'`]);
}

async function closeImmersive(deviceId) {
  const fg = await foreground(deviceId);
  if (!/ImmersiveActivity/i.test(fg.activity)) return false;
  const xml = await dump(deviceId, 'imm');
  const close = find(xml, n => label(n) === 'Close' && clickable(n));
  if (close) await tapNode(deviceId, close);
  else await back(deviceId);
  await sleep(1200);
  return true;
}

// Diálogos del sistema (ubicación, permisos, ANR) que tapan Facebook.
async function dismissSystemDialog(deviceId, xml) {
  const x = xml || await dump(deviceId, 'sysdlg');
  const dialog = /precisi[oó]n de la ubicaci[oó]n|no, gracias|location accuracy|no thanks|no responde|isn't responding|denegar|deny|permitir|allow|guardar tu informaci[oó]n|save your login|ahora no|not now/i.test(x);
  if (!dialog) return false;
  const no = find(x, n =>
    /^(No, gracias|No thanks|Denegar|Deny|Cancelar|Cancel|Cerrar|Close|Ahora no|Not now)$/i.test(label(n)) && clickable(n));
  if (no) {
    await tapNode(deviceId, no);
    await sleep(900);
    return true;
  }
  await back(deviceId);
  await sleep(900);
  return true;
}

// ---------------------------------------------------------------- dump
async function dump(deviceId, tag) {
  const base = `/sdcard/fb-${tag || 'dump'}`;
  for (let attempt = 0; attempt < 4; attempt++) {
    const file = `${base}${attempt >= 2 ? '-c' + attempt : ''}.xml`;
    try {
      const args = attempt >= 2
        ? ['-s', deviceId, 'shell', 'uiautomator', 'dump', '--compressed', file]
        : ['-s', deviceId, 'shell', 'uiautomator', 'dump', file];
      await adbText(args);
      const r = await adb(['-s', deviceId, 'exec-out', 'cat', file], { encoding: 'utf8' });
      const xml = String(r.stdout || '');
      if (xml.includes('<hierarchy')) return xml;
    } catch (e) { /* reintentar */ }
    await sleep(700);
  }
  return '';
}

// ---------------------------------------------------------------- bloqueos
const BLOCK_PATTERNS = [
  ['checkpoint', /confirm your identity|we need to confirm|verifica tu identidad|confirma tu identidad|comprueba tu identidad/i],
  ['suspended', /account has been disabled|cuenta (deshabilitada|suspendida)|your account is suspended|cuenta suspendida/i],
  ['blocked', /temporarily blocked|bloqueado temporalmente|try again later|int[ée]ntalo m[áa]s tarde|rate limit/i],
  ['session', /session expired|sesi[óo]n caducada|log in to continue|inicia sesi[óo]n para continuar|use another profile|create new account|logged out/i],
  ['network', /couldn't load|no internet|sin conexi[óo]n|network error|error de red/i]
];

function detectBlock(xml) {
  const all = texts(xml).join(' \n ');
  for (const [kind, re] of BLOCK_PATTERNS) {
    if (re.test(all)) {
      const line = all.split('\n').find(s => re.test(s)) || '';
      return { kind, text: line.trim().slice(0, 160) };
    }
  }
  return null;
}

async function rotation(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'window']);
    const m = /mRotation=(\d)/.exec(out);
    if (m) return Number(m[1]);
  } catch (e) { /* sin datos */ }
  return 0;
}

async function forcePortrait(deviceId) {
  try {
    await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
  } catch (e) { /* seguir */ }
  try {
    await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'system', 'user_rotation', '0']);
  } catch (e) { /* seguir */ }
}

async function lockPortrait(deviceId) {
  await forcePortrait(deviceId);
  await sleep(600);
  const r = await rotation(deviceId);
  if (r % 2 === 1) {
    // Reforzar si la app había solicitado horizontal.
    await forcePortrait(deviceId);
    await sleep(400);
  }
  return r;
}

module.exports = {
  FB_PKG,
  FB_ACTIVITY,
  nodes,
  attr,
  bounds,
  center,
  text,
  desc,
  label,
  clickable,
  find,
  findAll,
  texts,
  tap,
  tapNode,
  longPress,
  longPressNode,
  back,
  keyevent,
  swipe,
  screenSize,
  rotation,
  lockPortrait,
  forcePortrait,
  foreground,
  isInstalled,
  appVersion,
  wake,
  bringFront,
  forceStop,
  resetToFeed,
  launchUrl,
  closeImmersive,
  dismissSystemDialog,
  dump,
  detectBlock
};
