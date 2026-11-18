'use strict';

// Servicio de cola multi-publicación en 8791.
// Por defecto arranca PAUSADO: no lanza Likes hasta que se active.

const http = require('http');
const fs = require('fs');
const path = require('path');
const { DB_FILE, addPost, listPosts, nextPost, updatePost, clear, retryFailed, setting, setSetting } = require('./db');
const { ROOT, loadDevicesConfig } = require('../core/config');

const PORT = 8791;
const BRIDGE = 'http://127.0.0.1:8787';

let busy = false;
let lastError = '';

function enabled() {
  return setting('enabled', '0') === '1';
}

function json(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', c => { data += c; if (data.length > 2 * 1024 * 1024) req.destroy(); });
    req.on('end', () => { try { resolve(data ? JSON.parse(data) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

function bridgeJson(pathname, opts) {
  return fetch(BRIDGE + pathname, opts).then(r => r.json());
}

function platDevices(platform, all) {
  return all.filter(d => {
    const cfg = d.config || {};
    const p = String(cfg.platform || 'x').toLowerCase();
    return platform === 'facebook' ? p === 'facebook' : p !== 'facebook';
  });
}

async function runOnePost(post) {
  const devs = await bridgeJson('/api/devices');
  if (!devs.ok) throw new Error('No se pudo leer /api/devices');
  const list = platDevices(post.platform, devs.devices || []).filter(d => d.configured);
  if (!list.length) throw new Error('No hay equipos configurados para ' + post.platform);
  const ids = list.map(d => d.deviceId);
  const body = {
    action: post.platform === 'facebook' ? 'fbloop' : 'profileloop',
    platform: post.platform,
    deviceIds: ids,
    concurrency: 10,
    reaction: 'like',
    postUrl: post.url,
    author: post.author || '',
    text: post.text || '',
    profile: '',
    browsers: post.platform === 'x' ? ['brave', 'firefox'] : undefined,
    speedName: 'normal',
    returnToStart: true
  };
  const r = await fetch(BRIDGE + '/api/run', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  });
  const j = await r.json().catch(() => ({}));
  if (r.status === 409) return { busy: true };
  if (!r.ok) throw new Error(j.error || ('HTTP ' + r.status));

  const started = Date.now();
  while (true) {
    await new Promise(res => setTimeout(res, 5000));
    const st = await bridgeJson('/api/status').catch(() => null);
    if (!st) continue;
    if (!st.running) {
      return {
        ok: st.accountsOk || 0,
        fail: st.accountsFail || 0,
        skipped: st.skipped || 0,
        duration: Date.now() - started
      };
    }
    if (Date.now() - started > 3 * 60 * 60 * 1000) {
      throw new Error('Tiempo máximo del post excedido');
    }
  }
}

async function scheduler() {
  if (!enabled() || busy) {
    setTimeout(scheduler, 3000);
    return;
  }
  const post = nextPost();
  if (!post) {
    setTimeout(scheduler, 3000);
    return;
  }
  busy = true;
  lastError = '';
  updatePost(post.id, { status: 'running', started_at: new Date().toISOString() });
  try {
    const r = await runOnePost(post);
    if (r && r.busy) {
      // El puente está ocupado con un lote manual/ajeno: reintentar luego.
      updatePost(post.id, { status: 'pending', started_at: null });
    } else {
      updatePost(post.id, {
        status: r.fail > 0 ? 'failed' : 'done',
        finished_at: new Date().toISOString(),
        ok: r.ok || 0,
        fail: r.fail || 0,
        skipped: r.skipped || 0,
        error: r.fail > 0 ? `${r.fail} fallos` : ''
      });
    }
  } catch (e) {
    lastError = e.message;
    updatePost(post.id, {
      status: 'failed',
      finished_at: new Date().toISOString(),
      error: e.message.slice(0, 300)
    });
  } finally {
    busy = false;
    setTimeout(scheduler, 2000);
  }
}

const HTML = `<!DOCTYPE html>
<html lang="es"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Cola de publicaciones</title>
<style>
:root{--bg:#0a0c12;--panel:#121722;--line:#263043;--text:#e5e7eb;--muted:#94a3b8;--ok:#22c55e;--warn:#f59e0b;--err:#ef4444}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--text);font-family:Segoe UI,system-ui,sans-serif}
.wrap{max-width:1100px;margin:0 auto;padding:28px}
h1{font-size:28px;margin:0 0 6px}p.sub{color:var(--muted);margin:0 0 20px}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:16px}
button{background:#1f2937;color:#fff;border:1px solid var(--line);border-radius:10px;padding:10px 14px;cursor:pointer;font-weight:600}
button.primary{background:#2563eb;border-color:#2563eb}button.danger{background:#7f1d1d;border-color:#7f1d1d}
input,textarea{background:#0f1520;color:var(--text);border:1px solid var(--line);border-radius:10px;padding:10px;font:inherit}
input{width:100%}textarea{width:100%;min-height:70px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:16px;padding:18px;margin-bottom:18px}
table{width:100%;border-collapse:collapse;font-size:14px}th,td{padding:9px 8px;border-bottom:1px solid var(--line);text-align:left;vertical-align:top}
th{color:var(--muted);font-weight:600}.pill{display:inline-block;padding:3px 9px;border-radius:999px;font-size:12px;border:1px solid var(--line)}
.done{color:var(--ok)}.running{color:#60a5fa}.failed{color:var(--err)}.pending{color:var(--warn)}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:12px}@media(max-width:700px){.grid{grid-template-columns:1fr}}
label{display:block;color:var(--muted);font-size:12px;margin:0 0 5px}
</style></head><body><div class="wrap">
<h1>Cola de publicaciones</h1>
<p class="sub">Servicio aparte en :8791. Procesa una publicación a la vez, con todos los equipos de su plataforma. Arranca pausado.</p>
<div class="row"><span id="state" class="pill">...</span>
<button class="primary" onclick="act('start')">Activar cola</button>
<button onclick="act('pause')">Pausar</button>
<button onclick="act('retry')">Reintentar fallos</button>
<button class="danger" onclick="act('clear')">Vaciar</button></div>
<div class="card"><h3>Añadir publicación</h3>
<div class="grid"><div><label>URL</label><input id="url" placeholder="https://x.com/.../status/..."></div>
<div><label>Plataforma</label><select id="platform" style="width:100%;padding:10px;background:#0f1520;color:#fff;border:1px solid #263043;border-radius:10px"><option value="x">X</option><option value="facebook">Facebook</option></select></div>
<div><label>Autor (opcional)</label><input id="author" placeholder="Para anclar"></div>
<div><label>Texto (opcional)</label><input id="text" placeholder="Para anclar"></div></div>
<div class="row" style="margin-top:12px"><button class="primary" onclick="add()">Encolar</button></div></div>
<div class="card"><h3>Publicaciones</h3><table><thead><tr><th>#</th><th>URL</th><th>Plataforma</th><th>Estado</th><th>OK</th><th>Fallos</th><th>Omitidas</th><th>Creada</th></tr></thead><tbody id="rows"></tbody></table></div>
</div>
<script>
async function act(a){await fetch('/api/queue/'+a,{method:'POST'});load()}
async function add(){const url=document.getElementById('url').value.trim();const platform=document.getElementById('platform').value;
 if(!url){alert('Falta URL');return}
 const r=await fetch('/api/queue/posts',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({url,platform,author:document.getElementById('author').value,text:document.getElementById('text').value})});
 const j=await r.json();if(!j.ok)alert(j.error||'Error');else{document.getElementById('url').value='';load()}}
async function load(){const j=await (await fetch('/api/queue')).json();const s=document.getElementById('state');
 s.textContent=j.enabled?'ACTIVA':'PAUSADA';s.className='pill '+(j.enabled?'done':'pending');
 const rows=document.getElementById('rows');rows.innerHTML='';
 for(const p of j.posts){const tr=document.createElement('tr');
  tr.innerHTML='<td>'+p.id+'</td><td style="max-width:380px;word-break:break-all">'+p.url+'</td><td>'+p.platform+'</td>'+
  '<td class="'+p.status+'">'+p.status+'</td><td>'+p.ok+'</td><td>'+p.fail+'</td><td>'+p.skipped+'</td><td>'+(p.created_at||'').slice(0,19).replace('T',' ')+'</td>';
  rows.appendChild(tr)}}
load();setInterval(load,3000);
</script></body></html>`;

const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1');
  const p = u.pathname;
  if (req.method === 'GET' && (p === '/' || p === '/index.html')) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(HTML);
    return;
  }
  if (req.method === 'GET' && p === '/api/queue') {
    return json(res, 200, { ok: true, enabled: enabled(), busy, lastError, db: DB_FILE, posts: listPosts() });
  }
  if (req.method === 'POST' && p === '/api/queue/posts') {
    try {
      const body = await readBody(req);
      const list = Array.isArray(body.posts) ? body.posts : [body];
      let n = 0;
      for (const item of list) {
        const url = String(item.url || '').trim();
        if (!url) continue;
        addPost({
          url,
          platform: String(item.platform || 'x').toLowerCase() === 'facebook' ? 'facebook' : 'x',
          author: item.author || '',
          text: item.text || '',
          priority: item.priority
        });
        n++;
      }
      return json(res, 200, { ok: true, added: n });
    } catch (e) { return json(res, 400, { ok: false, error: e.message }); }
  }
  if (req.method === 'POST' && p === '/api/queue/start') {
    setSetting('enabled', '1');
    return json(res, 200, { ok: true, enabled: true });
  }
  if (req.method === 'POST' && p === '/api/queue/pause') {
    setSetting('enabled', '0');
    return json(res, 200, { ok: true, enabled: false });
  }
  if (req.method === 'POST' && p === '/api/queue/retry') {
    retryFailed();
    return json(res, 200, { ok: true });
  }
  if (req.method === 'POST' && p === '/api/queue/clear') {
    clear();
    return json(res, 200, { ok: true });
  }
  res.writeHead(404); res.end('No encontrado');
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`Cola de publicaciones: http://127.0.0.1:${PORT}/`);
  console.log(`SQLite: ${DB_FILE}`);
  console.log(`Estado: ${enabled() ? 'ACTIVA' : 'PAUSADA'}`);
  setTimeout(scheduler, 2000);
});


