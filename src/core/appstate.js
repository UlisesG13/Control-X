'use strict';

// Singletons de la aplicaciÃ³n: adb, CXT y devices.json.

const { DEFAULT_DEVICE_CFG } = require('./config');

let adbPath = null;
let wsapi = null;
let devicesConfig = { defaults: DEFAULT_DEVICE_CFG, devices: {} };

module.exports = {
  getAdbPath: () => adbPath,
  setAdbPath: v => { adbPath = v; },
  getWsapi: () => wsapi,
  setWsapi: v => { wsapi = v; },
  getDevicesConfig: () => devicesConfig,
  setDevicesConfig: v => { devicesConfig = v; }
};
