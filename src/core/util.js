'use strict';

// Utilidades básicas compartidas.

const { execFile } = require('child_process');

const sleep = ms => new Promise(r => setTimeout(r, ms));

function run(file, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true, ...opts },
      (err, stdout, stderr) => {
        if (err) { err.stdout = stdout; err.stderr = stderr; return reject(err); }
        resolve({ stdout, stderr });
      });
  });
}

module.exports = { sleep, run };
