'use strict';

// Servidor HTTP: puerto, panel y api.

const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const { exec } = require('child_process');
const { WSAPI_URL, loadDevicesConfig } = require('../core/config');
const { findAdb } = require('../core/adb');
const { Wsapi } = require('../core/wsapi');
const {
  setAdbPath, setWsapi, setDevicesConfig, getAdbPath, getDevicesConfig
} = require('../core/appstate');
const { handler, json } = require('./api');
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

  let port = 8787;
  const server = http.createServer((req, res) => {
    handler(req, res).catch(e => {
      try { json(res, 500, { ok: false, error: e.message }); } catch (x) {}
    });
  });

  await new Promise((resolve, reject) => {
    let tries = 0;
    const onError = e => {
      if (e.code === 'EADDRINUSE' && tries < 20) {
        tries++;
        port++;
        server.listen(port, '127.0.0.1');
      } else {
        server.removeListener('listening', onListening);
        reject(e);
      }
    };
    const onListening = () => {
      server.removeListener('error', onError);
      resolve();
    };
    server.on('error', onError);
    server.once('listening', onListening);
    server.listen(port, '127.0.0.1');
  });

  const url = `http://127.0.0.1:${port}/`;
  console.log('==============================================');
  console.log(' Puente X listo');
  console.log(' Panel: ' + url);
  console.log(' adb:   ' + getAdbPath());
  console.log('==============================================');
  console.log('Deja esta ventana abierta mientras uses el panel.');

  if (!noOpen) exec(`start "" "${url}"`);

  process.on('SIGINT', () => { console.log('\nCerrando…'); server.close(); process.exit(0); });
}

module.exports = { main };
