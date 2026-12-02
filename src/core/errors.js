'use strict';

// Errores de control: parada inmediata y cuentas omitidas.

const { sleep } = require('./util');
const { state } = require('./state');

function stoppedError() {
  const e = new Error('Detenido por el usuario');
  e.stopped = true;
  return e;
}

function throwIfStopped() {
  if (state.stop) throw stoppedError();
}

async function sleepStop(ms) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (state.stop) throw stoppedError();
    await sleep(Math.min(250, Math.max(1, end - Date.now())));
  }
}

function skipError(kind) {
  const msg = kind === 'restricted'
    ? 'acción bloqueada temporalmente (rate limit), se omite'
    : kind === 'session'
      ? 'sesión caducada, se omite'
      : kind === 'cloudflare'
        ? 'verificación de seguridad pendiente (Cloudflare), se omite'
        : kind === 'captcha'
          ? 'captcha de verificación humana, se omite'
          : 'suspendida, se omite';
  const e = new Error(msg);
  e.skip = true;
  e.kind = kind || 'suspended';
  return e;
}

module.exports = { stoppedError, throwIfStopped, sleepStop, skipError };
