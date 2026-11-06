'use strict';

// Registro en memoria y envío por SSE. Sin dependencias.

const logs = [];
let logSeq = 0;
const sseClients = new Set();

function broadcast(obj) {
  const line = 'data: ' + JSON.stringify(obj) + '\n\n';
  for (const res of sseClients) {
    try { res.write(line); } catch (e) { sseClients.delete(res); }
  }
}

function log(level, msg, extra) {
  const entry = { seq: ++logSeq, t: new Date().toISOString(), level, msg, ...(extra || {}) };
  logs.push(entry);
  if (logs.length > 2000) logs.splice(0, logs.length - 2000);
  console.log(`[${level}] ${msg}`);
  broadcast({ type: 'log', ...entry });
}

module.exports = { logs, log, broadcast, sseClients };
