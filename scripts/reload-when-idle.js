'use strict';

// Reinicia el puente y el runner de X cuando el puente está libre.
// Pensado para aplicarlo con una automatización cada pocos minutos:
//   node scripts/reload-when-idle.js
// No hace nada si hay un lote en curso. Se ejecuta una sola vez (lock).

const fs = require('fs');
const path = require('path');
const { execSync, spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const LOCK = path.join(__dirname, 'reload.lock');
const NODE = process.execPath;

async function main() {
  if (fs.existsSync(LOCK)) return;
  let st = null;
  try {
    const r = await fetch('http://127.0.0.1:8787/api/status');
    st = await r.json();
  } catch (e) {
    return; // puente caído: no hay nada que reiniciar aquí
  }
  if (st && st.running) return;

  fs.writeFileSync(LOCK, new Date().toISOString(), 'utf8');

  // Matar solo el proceso que escucha en 8787.
  try {
    const out = execSync('netstat -ano | findstr :8787', { encoding: 'utf8' });
    const pids = [...new Set(out.split(/\r?\n/)
      .map(l => l.trim().split(/\s+/).pop())
      .filter(p => /^\d+$/.test(p)))];
    for (const p of pids) {
      try { execSync('taskkill /PID ' + p + ' /F'); } catch (e) { /* ya no está */ }
    }
  } catch (e) { /* sin proceso */ }

  await new Promise(r => setTimeout(r, 3000));
  const bridge = spawn(NODE, ['puente.js', '--no-open'], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true
  });
  bridge.unref();

  await new Promise(r => setTimeout(r, 9000));
  const runner = spawn(NODE, ['scripts/x-runner.js'], {
    cwd: ROOT, detached: true, stdio: 'ignore', windowsHide: true
  });
  runner.unref();
}

main().catch(() => { /* silencioso: la automatización reintenta */ });
