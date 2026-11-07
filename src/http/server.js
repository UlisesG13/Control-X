'use strict';

// Servidor HTTP dual: panel de X en 8787 y panel de Facebook en 8788.

const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { exec } = require('child_process');
const { WSAPI_URL, loadDevicesConfig, PANEL_X_PORT, PANEL_FB_PORT } = require('../core/config');
const { findAdb } = require('../core/adb');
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
  try {
    xServer = await startServer(PANEL_X_PORT, 'x');
    fbServer = await startServer(PANEL_FB_PORT, 'fb');
  } catch (e) {
    if (e.code === 'EADDRINUSE') {
      console.error(`El puerto ${e.port} ya está ocupado. Cierra la otra instancia del puente y vuelve a intentar.`);
      process.exit(1);
    }
    throw e;
  }

  const xUrl = `http://127.0.0.1:${PANEL_X_PORT}/`;
  const fbUrl = `http://127.0.0.1:${PANEL_FB_PORT}/`;
  console.log('==============================================');
  console.log(' Puente listo');
  console.log(' Panel X:        ' + xUrl);
  console.log(' Panel Facebook: ' + fbUrl);
  console.log(' adb:            ' + getAdbPath());
  console.log('==============================================');
  console.log('Deja esta ventana abierta mientras uses los paneles.');

  if (!noOpen) {
    exec(`start "" "${xUrl}"`);
    setTimeout(() => { try { exec(`start "" "${fbUrl}"`); } catch (e) {} }, 700);
  }

  process.on('SIGINT', () => {
    console.log('\nCerrando…');
    try { xServer.close(); } catch (e) {}
    try { fbServer.close(); } catch (e) {}
    process.exit(0);
  });
}

module.exports = { main };
