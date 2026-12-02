'use strict';

// Runner de X: toma las URLs de scripts/x-queue.json y las procesa en lotes
// de hasta MAX_BATCH publicaciones. Cada cuenta da Like a todas seguidas
// (Firefox primero y luego Brave), con todos los equipos de X (1-20).

const path = require('path');
const {
  sleep, log, waitIdle, submit, devicesPlatform, readQueue, writeJsonAtomic, readJson
} = require('./lib');

const QUEUE = path.join(__dirname, 'x-queue.json');
const STATE = path.join(__dirname, 'x-state.json');
const MAX_BATCH = Number(process.env.CX_X_BATCH || 6);
const CONC_FIREFOX = Number(process.env.CX_X_CONC_FIREFOX || 18);
const CONC_BRAVE = Number(process.env.CX_X_CONC_BRAVE || 16);

const PACE_FF = { accountMin: 1200, accountMax: 3000, browserMin: 1200, browserMax: 2600, startJitter: 400 };
const PACE_BR = { accountMin: 1500, accountMax: 3500, browserMin: 1500, browserMax: 3000, startJitter: 400 };

async function runPass(browser, posts, conc, pace) {
  const devs = await devicesPlatform('x');
  if (!devs.length) { log('x: sin dispositivos; reintento'); return false; }
  const cfg = {};
  for (const d of devs) cfg[String(d.no)] = { browsers: [browser] };
  const body = {
    action: 'profileloop',
    deviceIds: devs.map(d => d.deviceId),
    concurrency: conc,
    browsers: [browser],
    deviceConfigs: cfg,
    postUrl: posts[0],
    posts,
    profile: process.env.CX_X_PROFILE || '',
    returnToStart: false,
    speedName: 'fast',
    pace
  };
  log('x: ' + browser + ' con ' + posts.length + ' post(s) en ' + devs.length + ' equipos');
  return submit(body);
}

(async () => {
  log('--- X runner listo (cola: ' + QUEUE + ')');
  for (;;) {
    try {
      const queue = readQueue(QUEUE);
      if (!queue.length) { await sleep(30000); continue; }

      const batch = queue.slice(0, MAX_BATCH);
      const state = readJson(STATE, {}) || {};
      if (!(await waitIdle(8 * 3600 * 1000, 'x'))) continue;

      state.current = batch;
      state.startedAt = new Date().toISOString();
      writeJsonAtomic(STATE, state);

      if (!(await runPass('firefox', batch, CONC_FIREFOX, PACE_FF))) continue;
      if (!(await waitIdle(6 * 3600 * 1000, 'x firefox'))) continue;

      if (!(await runPass('brave', batch, CONC_BRAVE, PACE_BR))) continue;
      if (!(await waitIdle(6 * 3600 * 1000, 'x brave'))) continue;

      const rest = readQueue(QUEUE).filter(u => !batch.includes(u));
      writeJsonAtomic(QUEUE, rest);

      state.current = [];
      state.lastBatch = { at: new Date().toISOString(), posts: batch };
      writeJsonAtomic(STATE, state);

      log('x: lote terminado (' + batch.length + ' post(s)). Pendientes: ' + rest.length);
    } catch (e) {
      log('x: error de ciclo: ' + e.message);
      await sleep(15000);
    }
  }
})().catch(e => { log('x: ERROR FATAL ' + e.message); process.exit(1); });
