'use strict';

// Servidor HTTP dual: panel de X en 8787 y panel de Facebook en 8788.

const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { exec } = require('child_process');
const { WSAPI_URL, loadDevicesConfig, PANEL_X_PORT, PANEL_FB_PORT } = require('../core/config');
const { findAdb } = require('../core/adb');
const { forcePortrait } = require('../core/orientation');
const { Wsapi } = require('../core/wsapi');
const {
  setAdbPath, setWsapi, setDevicesConfig, getAdbPath, getDevicesConfig
} = require('../core/appstate');
const { handler, json } = require('./api');

function startServer(port, panel) {
  const server = http.createServer((req, res) => {
    handler(req, res, panel).catch(e => {
      try { json(res, 500, { ok: false, error: e.message }); } catch (x) {}
    });
  });
  return new Promise((resolve, reject) => {
    server.once('error', e => { e.port = port; reject(e); });
    server.once('listening', () => resolve(server));
    server.listen(port, '127.0.0.1');
  });
}

async function main() {
  const noOpen = process.argv.includes('--no-open');

  // Marca de versión: permite saber qué código está corriendo de verdad.
  try {
    const hash = crypto.createHash('sha256').update(fs.readFileSync(__filename)).digest('hex').slice(0, 12);
    console.log(` puente.js ${hash} · ${new Date().toISOString()}`);
  } catch (e) { /* sin marca */ }

  setAdbPath(await findAdb());
  setWsapi(new Wsapi(WSAPI_URL));
  setDevicesConfig(loadDevicesConfig());
  console.log(` devices.json: ${Object.keys(getDevicesConfig().devices).length} dispositivo(s) configurado(s)`);

  let xServer;
  let fbServer;

  // Rol por PC: "x" (solo 8787), "facebook" (solo 8788) o "both".
  const roleRaw = String(process.env.CX_ROLE || 'both').toLowerCase();
  const role = ['x', 'facebook', 'both'].includes(roleRaw) ? roleRaw : 'both';
  const targets = role === 'both'
    ? [{ port: PANEL_X_PORT, panel: 'x', label: 'X' }, { port: PANEL_FB_PORT, panel: 'fb', label: 'Facebook' }]
    : role === 'x'
      ? [{ port: PANEL_X_PORT, panel: 'x', label: 'X' }]
      : [{ port: PANEL_FB_PORT, panel: 'fb', label: 'Facebook' }];

  const servers = [];
  try {
    for (const t of targets) {
      const server = await startServer(t.port, t.panel);
      servers.push({ ...t, server });
    }
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`El puerto ${e.port} ya está ocupado. Cierra la otra instancia del puente y vuelve a intentar.`);
      process.exit(1);
    }
    throw e;
  }

  console.log('==============================================');
  console.log(` Puente listo · rol: ${role}`);
  for (const s of servers) console.log(` Panel ${s.label}: http://127.0.0.1:${s.port}/`);
  console.log(' adb:            ' + getAdbPath());
  console.log('==============================================');
  console.log('Deja esta ventana abierta mientras uses el panel.');

  // En las PC de X, mantener los equipos en vertical aunque una app
  // reactive la auto-rotación.
  if (role !== 'facebook') {
    let enforcing = false;
    const enforcePortrait = async () => {
      if (enforcing) return;
      enforcing = true;
      try {
        const ws = getWsapi();
        if (!ws) return;
        const list = await ws.devices();
        const conf = getDevicesConfig();
        const xdevs = list.filter(d => {
          const cfg = conf.devices[String(d.no)] || conf.devices[d.deviceId];
          return cfg && cfg.platform !== 'facebook';
        });
        for (let i = 0; i < xdevs.length; i += 5) {
          await Promise.all(xdevs.slice(i, i + 5).map(d => forcePortrait(d.deviceId).catch(() => {})));
        }
      } catch (e) {
        /* CXT no disponible */
      } finally {
        enforcing = false;
      }
    };
    setTimeout(enforcePortrait, 3000);
    setInterval(enforcePortrait, 3000);
    console.log(' Bloqueo vertical: equipos X revisados cada 3 s');
  }

  if (!noOpen) {
    servers.forEach((s, i) => {
      setTimeout(() => { try { exec(`start "" "http://127.0.0.1:${s.port}/"`); } catch (e) {} }, i * 700);
    });
  }

  process.on('SIGINT', () => {
    console.log('\nCerrando…');
    for (const s of servers) {
      try { s.server.close(); } catch (e) {}
    }
    process.exit(0);
  });
}

module.exports = { main };


