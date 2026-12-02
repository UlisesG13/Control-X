'use strict';

// Facebook: resuelve enlaces cortos share/p a la URL canónica del post.
// Usa curl.exe (incluido en Windows) porque Facebook bloquea el fetch de Node.

const { execFile } = require('child_process');

const UA = 'facebookexternalhit/1.1 (+http://www.facebook.com/externalhit_uatext.php)';

function canonicalFrom(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return String(raw || ''); }

  if (u.pathname === '/story.php' || u.pathname === '/permalink.php') {
    const id = u.searchParams.get('story_fbid') || u.searchParams.get('fbid');
    const owner = u.searchParams.get('id');
    if (id && owner) return `https://www.facebook.com/story.php?story_fbid=${id}&id=${owner}`;
    if (id) return `https://www.facebook.com/story.php?story_fbid=${id}`;
  }

  const post = u.pathname.match(/^\/([A-Za-z0-9_.]+)\/posts\/(?:[^/]+\/)?(\d+)/);
  if (post) return `https://www.facebook.com/${post[1]}/posts/${post[2]}`;

  return u.toString();
}

function decodeEntities(s) {
  let out = String(s || '');
  for (let i = 0; i < 3; i++) {
    const next = out
      .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
      .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
      .replace(/&quot;/g, '"')
      .replace(/&#039;/g, "'")
      .replace(/&amp;/g, '&');
    if (next === out) break;
    out = next;
  }
  return out;
}

function __unusedDecode(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&amp;/g, '&');
}

function meta(html, prop) {
  const re = new RegExp('<meta[^>]+property=["\']' + prop + '["\'][^>]+content=["\']([^"\']*)["\']', 'i');
  const m = re.exec(html || '');
  return m ? m[1]
    .replace(/&#xa1;/gi, '¡')
    .replace(/&#xbf;/gi, '¿')
    .replace(/&#039;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .trim() : '';
}

function curl(url) {
  return new Promise((resolve, reject) => {
    const args = [
      '-sL', '--max-time', '20', '--compressed',
      '-H', 'accept-language: es-MX,es;q=0.9,en;q=0.8',
      '-H', 'user-agent: ' + UA,
      '-w', '\n===FBURL===%{url_effective}',
      url
    ];
    execFile('curl.exe', args, { maxBuffer: 16 * 1024 * 1024, windowsHide: true },
      (err, stdout) => {
        if (err) return reject(err);
        const out = String(stdout || '');
        const idx = out.lastIndexOf('===FBURL===');
        const html = idx >= 0 ? out.slice(0, idx) : out;
        const finalUrl = idx >= 0 ? out.slice(idx + '===FBURL==='.length).trim() : url;
        resolve({ html, finalUrl });
      });
  });
}

async function resolveFacebookUrl(raw) {
  const original = String(raw || '').trim();
  if (!/^https?:\/\//i.test(original)) return { original, url: original, author: '', text: '' };

  let html = '';
  let finalUrl = original;
  let error = '';
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      const r = await curl(original);
      html = r.html;
      finalUrl = r.finalUrl || original;
      if (meta(html, 'og:title') || meta(html, 'og:description')) break;
    } catch (e) {
      error = e.message;
    }
    await new Promise(resolve => setTimeout(resolve, 900));
  }
  if (!html) {
    return { original, url: original, author: '', text: '', error };
  }

  const ogUrl = meta(html, 'og:url');
  // Preferimos la URL final story.php: es la que la app abre de forma fiable.
  let url = '';
  for (const candidate of [finalUrl, ogUrl]) {
    if (candidate && /story_fbid=/.test(candidate)) {
      url = canonicalFrom(candidate);
      break;
    }
  }
  if (!url) url = canonicalFrom(ogUrl || finalUrl);
  const author = decodeEntities(meta(html, 'og:title')).replace(/\s*[|\--].*$/, '').trim();
  const text = decodeEntities(meta(html, 'og:description')).trim();
  return { original, url, author, text };
}

module.exports = { resolveFacebookUrl, canonicalFrom };
