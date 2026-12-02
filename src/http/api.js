'use strict';

// API HTTP y archivos estÃ¡ticos del panel.

const fs = require('fs');
const path = require('path');
const {
  STATIC_FILES, STATIC_FILES_FB, ROOT, loadDevicesConfig, normalizeOnlyAccounts,
  normalizeMaxAccounts, normalizePace
} = require('../core/config');
const { state } = require('../core/state');
const { logs, sseClients, log, broadcast } = require('../core/logger');
const { getAdbPath, getWsapi } = require('../core/appstate');
const { adb, adbText } = require('../core/adb');
const history = require('../core/history');
const { runBatch } = require('../batch/runner');
const { resolveFacebookUrl } = require('../facebook/url');
const fbAccounts = require('../facebook/accounts');
function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 2 * 1024 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

// Diagnóstico ligero de un móvil: estado, batería, pantalla y navegadores.
async function deviceDiag(id) {
  const out = { deviceId: id };
  out.adb = await adbText(['-s', id, 'get-state']).catch(() => 'desconocido');
  out.model = await adbText(['-s', id, 'shell', 'getprop', 'ro.product.model']).catch(() => '');
  out.android = await adbText(['-s', id, 'shell', 'getprop', 'ro.build.version.release']).catch(() => '');

  const bat = await adbText(['-s', id, 'shell', 'dumpsys', 'battery']).catch(() => '');
  const level = /level:\s*(\d+)/.exec(bat);
  const status = /status:\s*(\d+)/.exec(bat);
  const temp = /temperature:\s*(\d+)/.exec(bat);
  out.battery = {
    level: level ? Number(level[1]) : null,
    charging: status ? Number(status[1]) === 2 : null,
    temperature: temp ? Number(temp[1]) / 10 : null
  };

  const power = await adbText(['-s', id, 'shell', 'dumpsys', 'power']).catch(() => '');
  const wake = /mWakefulness=(\w+)/.exec(power);
  out.screen = wake ? (wake[1].toLowerCase() === 'awake' ? 'encendida' : 'apagada') : 'NO CONFIRMADO';

  const pkgs = await adbText(['-s', id, 'shell', 'pm', 'list', 'packages']).catch(() => '');
  out.brave = /package:com\.brave\.browser/.test(pkgs);
  out.firefox = /package:org\.mozilla\.firefox/.test(pkgs);
  out.checkedAt = new Date().toISOString();
  return out;
}

async function handler(req, res, panel) {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  const staticFiles = panel === 'fb' ? STATIC_FILES_FB : STATIC_FILES;

  if (req.method === 'GET' && staticFiles[p]) {
    const [rel, type] = staticFiles[p];
    fs.readFile(path.join(ROOT, rel), (err, buf) => {
      if (err) { res.writeHead(404); res.end('No encontrado'); return; }
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store' });
      res.end(buf);
    });
    return;
  }

  if (req.method === 'GET' && p === '/api/health') {
    return json(res, 200, {
      ok: true,
      adb: getAdbPath(),
      wsapi: !!(getWsapi() && getWsapi().ws && getWsapi().ws.readyState === 1),
      running: state.running,
      paused: state.paused,
      role: String(process.env.CX_ROLE || 'both').toLowerCase()
    });
  }

  if (req.method === 'GET' && p === '/api/devices') {
    try {
      const conf = loadDevicesConfig();
      const list = await getWsapi().devices();
      const devices = list.map(d => {
        const key = String(d.no);
        const configured = !!(conf.devices[key] || conf.devices[d.deviceId]);
        const cfg = conf.devices[key] || conf.devices[d.deviceId] || conf.defaults;
        return { ...d, config: cfg, configured };
      });
      return json(res, 200, { ok: true, devices, defaults: conf.defaults });
    } catch (e) {
      return json(res, 503, { ok: false, error: e.message });
    }
  }

  if (req.method === 'GET' && p === '/api/status') {
    return json(res, 200, {
      running: state.running,
      paused: state.paused,
      total: state.total, done: state.done, ok: state.ok, fail: state.fail,
      skipped: state.skipped,
      accountsOk: state.accountsOk, accountsFail: state.accountsFail,
      current: Array.from(state.current.entries()).map(([deviceId, v]) => ({ deviceId, ...v }))
    });
  }

  if (req.method === 'GET' && p === '/api/log') {
    const since = Number(u.searchParams.get('since') || 0);
    return json(res, 200, { ok: true, entries: logs.filter(e => e.seq > since) });
  }

  if (req.method === 'GET' && p === '/api/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-store',
      Connection: 'keep-alive'
    });
    res.write('retry: 2000\n\n');
    sseClients.add(res);
    const ping = setInterval(() => { try { res.write(': ping\n\n'); } catch (e) {} }, 15000);
    req.on('close', () => { clearInterval(ping); sseClients.delete(res); });
    return;
  }

  if (req.method === 'POST' && p === '/api/run') {
    try {
      const body = await readBody(req);
      const action = body.action || 'openlike';
      const ids = Array.isArray(body.deviceIds) ? body.deviceIds : [];
      const conc = Number(body.concurrency || 1);
      if (!ids.length) return json(res, 400, { ok: false, error: 'Sin dispositivos' });
      if (!['open', 'like', 'openlike', 'profileloop', 'fbloop'].includes(action)) {
        return json(res, 400, { ok: false, error: 'Acción inválida' });
      }

      const requestedPlatform = String(body.platform || '').toLowerCase();
      const isFb = action === 'fbloop' || requestedPlatform === 'facebook';
      const reaction = String(body.reaction || 'Like').toLowerCase();
      if (isFb && !['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'].includes(reaction)) {
        return json(res, 400, { ok: false, error: 'Reacción no válida' });
      }
      const reactions = isFb && Array.isArray(body.reactions)
        ? body.reactions.map(r => String(r).toLowerCase()).filter(r => ['like', 'love', 'care', 'haha', 'wow', 'sad', 'angry'].includes(r))
        : [];

      const deviceConfigs = body.deviceConfigs && typeof body.deviceConfigs === 'object' &&
        !Array.isArray(body.deviceConfigs) ? body.deviceConfigs : {};
      const onlyAccounts = isFb
        ? (Array.isArray(body.onlyAccounts)
          ? body.onlyAccounts.map(x => String(x || '').trim()).filter(Boolean)
          : [])
        : normalizeOnlyAccounts(body.onlyAccounts);
      const onlyByDevRaw = body.onlyAccountsByDevice && typeof body.onlyAccountsByDevice === 'object' &&
        !Array.isArray(body.onlyAccountsByDevice) ? body.onlyAccountsByDevice : {};
      const onlyAccountsByDevice = {};
      for (const [k, v] of Object.entries(onlyByDevRaw)) {
        const list = isFb
          ? (Array.isArray(v) ? v : [v]).map(x => String(x || '').trim()).filter(Boolean)
          : normalizeOnlyAccounts(v);
        if (list.length) onlyAccountsByDevice[k] = list;
      }
      // Varias publicaciones en un solo lote (X): cada cuenta recorre
      // todas seguidas, sin volver a cambiar de sesión.
      const rawPosts = Array.isArray(body.posts) ? body.posts.filter(Boolean) : [];
      // Facebook: lista de publicaciones por lote (cada cuenta da Like a todas).
      const fbPosts = isFb ? rawPosts.map(x => (typeof x === 'string'
        ? { url: x, author: '', text: '' }
        : {
            url: String((x && x.url) || '').trim(),
            author: String((x && x.author) || '').trim(),
            text: String((x && x.text) || '').trim()
          })).filter(x => x.url).slice(0, 20) : [];
      const xPosts = isFb ? [] : [...new Set(rawPosts.map(x => String(x || '').trim())
        .map(u => u.replace(/[?#].*$/, '').replace(/\/photo\/\d+$/, '').replace(/\/$/, ''))
        .filter(Boolean))].slice(0, 40);

      const opts = {
        platform: isFb ? 'facebook' : 'x',
        posts: isFb ? fbPosts : xPosts,
        reaction: isFb ? reaction : '',
        reactions: reactions.length ? reactions : [],
        profile: String(body.profile || '').trim().replace(/^@/, ''),
        returnToStart: body.returnToStart !== false,
        maxAccounts: normalizeMaxAccounts(body.maxAccounts),
        browser: String(body.browser || 'brave').toLowerCase() === 'firefox' ? 'firefox' : 'brave',
        navMode: String(body.navMode || 'direct').toLowerCase() === 'xsearch' ? 'xsearch' : 'direct',
        postUrl: isFb
          ? String(body.postUrl || '').trim()
          : String(body.postUrl || '').trim()
            .replace(/[?#].*$/, '')
            .replace(/\/photo\/\d+$/, '')
            .replace(/\/$/, ''),
        author: isFb ? String(body.author || '').trim() : '',
        text: isFb ? String(body.text || '').trim() : '',
        deviceConfigs,
        onlyAccounts,
        onlyAccountsByDevice,
        speedName: String(body.speedName || '').slice(0, 20),
        browsers: Array.isArray(body.browsers)
          ? body.browsers.map(b => String(b).toLowerCase())
            .filter(b => b === 'brave' || b === 'firefox')
          : null,
        pace: normalizePace(body.pace)
      };
      if (isFb) {
        const FB_URL = /^https?:\/\/(www\.|m\.)?(facebook\.com\/(share\/(?:(?:p|r|v)\/)?[A-Za-z0-9]+\/?|[A-Za-z0-9_.-]+\/posts\/\d+|reel\/\d+|videos\/[^\s?#]+|story\.php\?[^\s]+|permalink\.php\?[^\s]+)|fb\.watch\/[A-Za-z0-9_-]+)/i;
        for (const p of opts.posts) {
          if (!p || !p.url) continue;
          if (!FB_URL.test(p.url)) {
            return json(res, 400, { ok: false, error: 'URL de Facebook no valida en la lista' });
          }
        }
        if (!opts.postUrl && opts.posts.length) opts.postUrl = opts.posts[0].url;
        if (!opts.postUrl || !FB_URL.test(opts.postUrl)) {
          return json(res, 400, { ok: false, error: 'URL de Facebook no valida' });
        }
      } else {
        const X_URL = /^https?:\/\/(www\.)?(x|twitter)\.com\/[A-Za-z0-9_]+\/status\/\d+$/i;
        if (action === 'profileloop') {
          if (opts.profile && !/^[A-Za-z0-9_]{1,15}$/.test(opts.profile)) {
            return json(res, 400, { ok: false, error: 'Nombre de perfil no valido' });
          }
          for (const v of Object.values(deviceConfigs)) {
            if (!v || v.profile == null) continue;
            const pr = String(v.profile).trim().replace(/^@/, '');
            if (pr && !/^[A-Za-z0-9_]{1,15}$/.test(pr)) {
              return json(res, 400, { ok: false, error: 'Perfil por dispositivo no valido' });
            }
          }
        }
        if (opts.postUrl && !X_URL.test(opts.postUrl)) {
          return json(res, 400, { ok: false, error: 'URL de post no valida' });
        }
        for (const u of opts.posts) {
          if (!X_URL.test(u)) {
            return json(res, 400, { ok: false, error: 'URL de post no valida en la lista' });
          }
        }
        if (!opts.postUrl && opts.posts.length) opts.postUrl = opts.posts[0];
      }

      if (state.running) return json(res, 409, { ok: false, error: 'Ya hay una tarea en curso' });

      runBatch(action, ids, conc, opts).catch(e => {
        state.running = false;
        log('err', 'Error de lote: ' + e.message);
        broadcast({
          type: 'done', ok: state.ok, fail: state.fail, skipped: state.skipped,
          accountsOk: state.accountsOk, accountsFail: state.accountsFail,
          total: state.total, stopped: false
        });
      });
      return json(res, 202, { ok: true, accepted: true });
    } catch (e) {
      return json(res, 400, { ok: false, error: e.message });
    }
  }

  if (req.method === 'POST' && p === '/api/stop') {
    state.stop = true;
    state.paused = false;
    const from = req.headers.referer || req.headers.origin || 'sin referer';
    log('warn', `Detención solicitada (${from})`);
    return json(res, 200, { ok: true });
  }

  if (req.method === 'POST' && p === '/api/pause') {
    if (!state.running) return json(res, 409, { ok: false, error: 'No hay tarea en curso' });
    state.paused = true;
    log('warn', 'Pausa solicitada: se aplicará al terminar la cuenta o equipo actual');
    broadcast({ type: 'paused', paused: true });
    return json(res, 200, { ok: true, paused: true });
  }

  if (req.method === 'POST' && p === '/api/resume') {
    state.paused = false;
    log('info', 'Lote reanudado');
    broadcast({ type: 'paused', paused: false });
    return json(res, 200, { ok: true, paused: false });
  }

  if (req.method === 'GET' && p === '/api/history') {
    return json(res, 200, { ok: true, entries: history.list() });
  }

  if (req.method === 'DELETE' && p === '/api/history') {
    history.clear();
    log('info', 'Historial borrado');
    return json(res, 200, { ok: true });
  }

  if (req.method === 'GET' && p.startsWith('/api/device/') && p.endsWith('/diag')) {
    const id = decodeURIComponent(p.slice('/api/device/'.length, -'/diag'.length));
    if (!id) return json(res, 400, { ok: false, error: 'Falta deviceId' });
    try {
      return json(res, 200, { ok: true, ...(await deviceDiag(id)) });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  }

  if (req.method === 'GET' && p === '/api/fb/resolve') {
    const raw = String(u.searchParams.get('url') || '').trim();
    if (!raw) return json(res, 400, { ok: false, error: 'Falta url' });
    try {
      const r = await resolveFacebookUrl(raw);
      return json(res, 200, { ok: true, ...r });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  }

  if (req.method === 'GET' && p === '/api/fb/accounts') {
    const id = String(u.searchParams.get('deviceId') || '').trim();
    if (!id) return json(res, 400, { ok: false, error: 'Falta deviceId' });
    if (state.running) return json(res, 409, { ok: false, error: 'Hay un lote en curso' });
    try {
      const r = await fbAccounts.listAccounts(id);
      return json(res, 200, { ok: true, deviceId: id, ...r });
    } catch (e) {
      return json(res, 500, { ok: false, error: e.message });
    }
  }

  if (req.method === 'GET' && p === '/api/shot') {
    const id = u.searchParams.get('deviceId');
    if (!id) return json(res, 400, { ok: false, error: 'Falta deviceId' });
    try {
      const r = await adb(['-s', id, 'exec-out', 'screencap', '-p'], {
        encoding: 'buffer', maxBuffer: 30 * 1024 * 1024
      });
      res.writeHead(200, { 'Content-Type': 'image/png', 'Cache-Control': 'no-store' });
      res.end(r.stdout);
    } catch (e) {
      res.writeHead(500); res.end('Error de captura');
    }
    return;
  }

  res.writeHead(404);
  res.end('No encontrado');
}

module.exports = { json, readBody, handler };

