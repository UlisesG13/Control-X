'use strict';

// Estado del lote y reparto de slots de puertos para los forwards de adb.

const { MAX_SLOTS } = require('./config');

const state = {
  running: false,
  paused: false,
  stop: false,
  total: 0,
  done: 0,
  ok: 0,
  fail: 0,
  skipped: 0,
  accountsOk: 0,
  accountsFail: 0,
  current: new Map()
};

const freeSlots = Array.from({ length: MAX_SLOTS }, (_, i) => i);
const slotOwner = new Map();

function acquireSlot(deviceId) {
  const slot = freeSlots.shift();
  if (slot === undefined) throw new Error('Sin puertos libres');
  slotOwner.set(deviceId, slot);
  return slot;
}

function releaseSlot(deviceId) {
  const slot = slotOwner.get(deviceId);
  if (slot === undefined) return;
  slotOwner.delete(deviceId);
  freeSlots.push(slot);
  freeSlots.sort((a, b) => a - b);
}

// Recupera todos los slots al iniciar un lote (por si un cierre brusco
// dejó alguno retenido).
function resetSlots() {
  freeSlots.length = 0;
  for (let i = 0; i < MAX_SLOTS; i++) freeSlots.push(i);
  slotOwner.clear();
}

module.exports = { state, freeSlots, acquireSlot, releaseSlot, resetSlots };
