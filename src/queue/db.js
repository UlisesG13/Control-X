'use strict';

// Cola persistente de publicaciones. Usa SQLite integrado de Node 22+.
// No da Likes por sí sola: solo guarda el orden y el estado.

const path = require('path');
const { DatabaseSync } = require('node:sqlite');
const { ROOT } = require('../core/config');

const DB_FILE = path.join(ROOT, 'queue.db');
const db = new DatabaseSync(DB_FILE);

db.exec(`
  CREATE TABLE IF NOT EXISTS posts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    url TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT 'x',
    author TEXT NOT NULL DEFAULT '',
    text TEXT NOT NULL DEFAULT '',
    priority INTEGER NOT NULL DEFAULT 50,
    status TEXT NOT NULL DEFAULT 'pending',
    created_at TEXT NOT NULL,
    started_at TEXT,
    finished_at TEXT,
    ok INTEGER NOT NULL DEFAULT 0,
    fail INTEGER NOT NULL DEFAULT 0,
    skipped INTEGER NOT NULL DEFAULT 0,
    error TEXT NOT NULL DEFAULT ''
  );
  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);

function setting(key, fallback) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : fallback;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function addPost(p) {
  const now = new Date().toISOString();
  const priority = Number.isFinite(Number(p.priority)) ? Number(p.priority) : 50;
  const info = db.prepare(`
    INSERT INTO posts (url, platform, author, text, priority, status, created_at)
    VALUES (?, ?, ?, ?, ?, 'pending', ?)
  `).run(String(p.url), p.platform === 'facebook' ? 'facebook' : 'x',
    String(p.author || ''), String(p.text || ''), priority, now);
  return Number(info.lastInsertRowid);
}

function listPosts() {
  return db.prepare('SELECT * FROM posts ORDER BY priority DESC, id ASC').all();
}

function nextPost() {
  return db.prepare("SELECT * FROM posts WHERE status = 'pending' ORDER BY priority DESC, id ASC LIMIT 1").get();
}

function updatePost(id, fields) {
  const keys = Object.keys(fields);
  if (!keys.length) return;
  const sets = keys.map(k => `${k} = ?`).join(', ');
  db.prepare(`UPDATE posts SET ${sets} WHERE id = ?`).run(...keys.map(k => fields[k]), id);
}

function clear() {
  db.exec('DELETE FROM posts;');
}

function retryFailed() {
  db.prepare("UPDATE posts SET status = 'pending', error = '' WHERE status IN ('failed','unverified')").run();
}

module.exports = {
  DB_FILE,
  addPost,
  listPosts,
  nextPost,
  updatePost,
  clear,
  retryFailed,
  setting,
  setSetting
};
