'use strict';

// Configuración, rutas, normalizadores y lectura de devices.json.

const fs = require('fs');
const path = require('path');
const { log } = require('./logger');

const ROOT = path.resolve(__dirname, '..', '..');

// Archivos estáticos del panel.
const STATIC_FILES = {
  '/': ['panel/index.html', 'text/html; charset=utf-8'],
  '/panel.html': ['panel/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['panel/index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['panel/styles.css', 'text/css; charset=utf-8'],
  '/app.js': ['panel/app.js', 'application/javascript; charset=utf-8']
};

// Panel independiente de Facebook en 8788. Reutiliza styles.css y añade fb.css.
const STATIC_FILES_FB = {
  '/': ['panel-fb/index.html', 'text/html; charset=utf-8'],
  '/panel.html': ['panel-fb/index.html', 'text/html; charset=utf-8'],
  '/index.html': ['panel-fb/index.html', 'text/html; charset=utf-8'],
  '/styles.css': ['panel/styles.css', 'text/css; charset=utf-8'],
  '/fb.css': ['panel-fb/fb.css', 'text/css; charset=utf-8'],
  '/app.js': ['panel-fb/app.js', 'application/javascript; charset=utf-8']
};

const PANEL_X_PORT = 8787;
const PANEL_FB_PORT = 8788;

const WSAPI_URL = 'ws://127.0.0.1:22223';
const X_URL = 'https://x.com/home';
const ACCOUNTS_URL = 'https://x.com/account/switch';
const BRAVE_PKG = 'com.brave.browser';
const BRAVE_ACTIVITY = BRAVE_PKG + '/com.google.android.apps.chrome.Main';
const FIREFOX_PKG = 'org.mozilla.firefox';
const FIREFOX_ACTIVITY = FIREFOX_PKG + '/.App';
const PORT_BASE = 9301;
// Slots = equipos que pueden trabajar a la vez. Cada slot usa un puerto
// (9301 + slot). 20 de fabrica; se puede subir con CX_MAX_SLOTS hasta 64.
const MAX_SLOTS = Math.max(1, Math.min(64, Number(process.env.CX_MAX_SLOTS) || 20));
const DEVICES_CONF = path.join(ROOT, 'devices.json');

const DEFAULT_DEVICE_CFG = {
  platform: 'x',
  browser: 'brave',
  maxAccounts: 0,
  navMode: 'direct'
};

// 0 = todas las cuentas detectadas. Cualquier valor > 0 se limita a 1..50.
function normalizeMaxAccounts(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.max(1, Math.min(50, Math.floor(n)));
}

// Lista opcional de cuentas concretas (para reintentar solo los fallos).
function normalizeOnlyAccounts(v) {
  const src = Array.isArray(v) ? v : (v != null ? [v] : []);
  const out = [];
  for (const h of src) {
    const s = String(h || '').trim().replace(/^@/, '');
    if (/^[A-Za-z0-9_]{1,15}$/.test(s) && !out.includes(s)) out.push(s);
  }
  return out;
}

// Ritmo del lote: pausas entre cuentas/navegadores y arranque escalonado.
function normalizePace(p) {
  const q = p && typeof p === 'object' ? p : {};
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) ? Math.max(0, n) : d; };
  const accountMin = num(q.accountMin, 5000);
  const accountMax = Math.max(accountMin, num(q.accountMax, 14000));
  const browserMin = num(q.browserMin, 6000);
  const browserMax = Math.max(browserMin, num(q.browserMax, 16000));
  return { accountMin, accountMax, browserMin, browserMax, startJitter: num(q.startJitter, 2500) };
}

function paceDelay(pace, minKey, maxKey) {
  const min = pace[minKey];
  const max = pace[maxKey];
  return min + Math.floor(Math.random() * Math.max(1, max - min));
}

// Un dispositivo puede recorrer los dos navegadores. Se acepta una lista
// ("browsers") o un solo navegador ("browser"); sin lista se usa el de siempre.
function normalizeBrowsers(raw, fallback) {
  const src = Array.isArray(raw) ? raw : (raw != null ? [raw] : []);
  const out = [];
  for (const b of src) {
    const v = String(b).toLowerCase() === 'firefox' ? 'firefox'
      : String(b).toLowerCase() === 'brave' ? 'brave' : null;
    if (v && !out.includes(v)) out.push(v);
  }
  if (!out.length && Array.isArray(fallback)) {
    for (const b of fallback) {
      const v = String(b).toLowerCase() === 'firefox' ? 'firefox' : 'brave';
      if (!out.includes(v)) out.push(v);
    }
  }
  return out;
}

function normalizeDeviceCfg(raw, base) {
  const d = { ...DEFAULT_DEVICE_CFG, ...(base || {}) };
  const r = raw && typeof raw === 'object' ? raw : {};
  const platform = String(r.platform != null ? r.platform : d.platform).toLowerCase() === 'facebook'
    ? 'facebook' : 'x';
  const browser = String(r.browser != null ? r.browser : d.browser).toLowerCase() === 'firefox'
    ? 'firefox' : 'brave';
  const browsers = normalizeBrowsers(
    r.browsers != null ? r.browsers : d.browsers,
    [browser]
  );
  const navMode = String(r.navMode != null ? r.navMode : d.navMode).toLowerCase() === 'xsearch'
    ? 'xsearch' : 'direct';
  return {
    platform,
    browser,
    browsers,
    maxAccounts: normalizeMaxAccounts(r.maxAccounts != null ? r.maxAccounts : d.maxAccounts),
    navMode
  };
}

// Se lee al arrancar y otra vez al inicio de cada lote.
function loadDevicesConfig() {
  let raw = {};
  try {
    raw = JSON.parse(fs.readFileSync(DEVICES_CONF, 'utf8'));
  } catch (e) {
    if (e.code !== 'ENOENT') log('warn', 'devices.json no se pudo leer: ' + e.message);
    raw = {};
  }
  const defaults = normalizeDeviceCfg(raw.defaults || {}, DEFAULT_DEVICE_CFG);
  const devices = {};
  for (const [k, v] of Object.entries(raw)) {
    if (k === 'defaults') continue;
    if (v && typeof v === 'object') devices[k] = normalizeDeviceCfg(v, defaults);
  }
  return { defaults, devices };
}

// Precedencia: defaults -> campos globales del payload -> devices.json ->
// config por dispositivo del panel.
// El perfil NO se configura por dispositivo: las cuentas de X se leen del
// navegador en cada corrida y cambian cuando banean una cuenta. `profile`
// solo se acepta en la peticion (modo "ultima publicacion"), nunca guardado.
function resolveDeviceCfg(dev, opts) {
  const conf = (opts && opts.devicesConfig) || { defaults: DEFAULT_DEVICE_CFG, devices: {} };
  const fileCfg = conf.devices[String(dev.no)] || conf.devices[dev.deviceId] || {};
  const panelAll = (opts && opts.deviceConfigs) || {};
  const panelCfg = panelAll[String(dev.no)] || panelAll[dev.deviceId] || {};
  const hasPanelCfg = !!(panelAll[String(dev.no)] || panelAll[dev.deviceId]);
  const legacy = hasPanelCfg ? {} : {
    platform: opts && opts.platform,
    browser: opts && opts.browser,
    browsers: opts && (Array.isArray(opts.browsers) && opts.browsers.length
      ? opts.browsers.slice()
      : (opts.browser ? [opts.browser] : undefined)),
    maxAccounts: opts && opts.maxAccounts,
    navMode: opts && opts.navMode
  };
  const merged = { ...conf.defaults, ...legacy, ...fileCfg, ...panelCfg };
  const cfg = normalizeDeviceCfg(merged, conf.defaults);
  if (opts && opts.profile) {
    const pr = String(opts.profile).trim().replace(/^@/, '');
    cfg.profile = /^[A-Za-z0-9_]{1,15}$/.test(pr) ? pr : '';
  }
  return cfg;
}

module.exports = {
  ROOT,
  STATIC_FILES,
  STATIC_FILES_FB,
  PANEL_X_PORT,
  PANEL_FB_PORT,
  WSAPI_URL,
  X_URL,
  ACCOUNTS_URL,
  BRAVE_PKG,
  BRAVE_ACTIVITY,
  FIREFOX_PKG,
  FIREFOX_ACTIVITY,
  PORT_BASE,
  MAX_SLOTS,
  DEVICES_CONF,
  DEFAULT_DEVICE_CFG,
  normalizeMaxAccounts,
  normalizeOnlyAccounts,
  normalizePace,
  paceDelay,
  normalizeBrowsers,
  normalizeDeviceCfg,
  loadDevicesConfig,
  resolveDeviceCfg
};

