'use strict';

// Orientación: bloqueo vertical a nivel de sistema Android.
// Se usa en los equipos de X y al iniciar cualquier acción del puente.

const { adbText } = require('./adb');
const { sleep } = require('./util');

async function forcePortrait(deviceId) {
  try {
    await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'system', 'accelerometer_rotation', '0']);
  } catch (e) { /* seguir */ }
  try {
    await adbText(['-s', deviceId, 'shell', 'settings', 'put', 'system', 'user_rotation', '0']);
  } catch (e) { /* seguir */ }
}
async function rotation(deviceId) {
  try {
    const out = await adbText(['-s', deviceId, 'shell', 'dumpsys', 'window']);
    const m = /mRotation=(\d)/.exec(out);
    if (m) return Number(m[1]);
  } catch (e) { /* sin datos */ }
  return 0;
}

async function lockPortrait(deviceId) {
  await forcePortrait(deviceId);
  await sleep(600);
  const r = await rotation(deviceId);
  if (r % 2 === 1) {
    await forcePortrait(deviceId);
    await sleep(400);
  }
  return r;
}

module.exports = { forcePortrait, rotation, lockPortrait };


