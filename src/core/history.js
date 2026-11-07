'use strict';

// Historial de lotes en disco. Sin dependencias.

const fs = require('fs');
const path = require('path');
const { ROOT } = require('./config');

const FILE = path.join(ROOT, 'history.json');
const MAX = 60;

function readAll() {
  try {
    const raw = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return Array.isArray(raw) ? raw : [];
  } catch (e) {
    return [];
  }
}

function list() {
  return readAll();
}

function add(entry) {
  const all = readAll();
  all.unshift(entry);
  if (all.length > MAX) all.length = MAX;
  try {
    fs.writeFileSync(FILE, JSON.stringify(all, null, 2), 'utf8');
  } catch (e) { /* sin historial */ }
  return entry;
}

function clear() {
  try {
    fs.writeFileSync(FILE, '[]', 'utf8');
  } catch (e) { /* nada */ }
}

module.exports = { list, add, clear };
