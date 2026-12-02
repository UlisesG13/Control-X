'use strict';

// Firefox: abrir la publicacion, localizar el corazon rosa y dar Like.

const {
  ffAdb, ffDump, ffDumpNoPromo, ffNavigate, ffPageUrl, ffFindNode, ffFindTimestamp,
  ffFindLike, ffIsPinned, ffKey, ffTap, ffCenter, ffBounds, ffText, ffDesc, ffNodes, ffAttr
} = require('./ui');
const { ffCheckSuspension } = require('./accounts');
const { adb } = require('../core/adb');
const { sleep } = require('../core/util');
const { sleepStop, throwIfStopped, skipError } = require('../core/errors');
const { classifySuspension } = require('../core/suspension');
async function ffOpenLatestPost(deviceId, profile) {
  throwIfStopped();
  await ffNavigate(deviceId, 'https://x.com/' + profile);
  await sleep(5000);

  // Mejora 3: suspensión en el perfil, antes de abrir el post y dar Like.
  const sus = await ffCheckSuspension(deviceId, 'prof_sus');
  if (sus) throw skipError(sus.kind);

  let target = null;
  for (let attempt = 0; attempt < 4 && !target; attempt++) {
    await ffKey(deviceId, 93);
    await sleep(6000);
    const xml = await ffDump(deviceId, 'prof', true);
    const posts = ffNodes(xml)
      .filter(n => {
        const t = ffAttr(n, 'text') || '';
        return t.length > 60 && ffAttr(n, 'class') === 'android.view.View' && ffAttr(n, 'clickable') === 'true';
      })
      .map(n => ({ text: ffText(n), bounds: ffBounds(n) }))
      .filter(p => p.bounds && p.bounds.y1 >= 0 && p.bounds.y2 > p.bounds.y1 + 100);
    const latest = posts
      .filter(p => !ffIsPinned(p.text))
      .sort((a, b) => a.bounds.y1 - b.bounds.y1)[0];
    if (!latest) continue;
    const ts = ffFindTimestamp(xml, latest.bounds);
    if (ts) target = { post: latest, ts };
  }
  if (!target) throw new Error('No pude localizar la última publicación no fijada');

  const c = ffCenter(target.ts);
  await ffTap(deviceId, c.x, c.y);
  await sleep(8000);
  return target;
}

// En la pagina del post, baja hasta el Like y lo pulsa si hace falta.
// (Respaldo por arbol; el flujo principal usa la URL y el corazon por color.)
async function ffLikePost(deviceId) {
  throwIfStopped();
  // Antes de tocar el Like: comprobar suspensión/rate limit en la página del post.
  const sus = await ffCheckSuspension(deviceId, 'like_sus');
  if (sus) throw skipError(sus.kind);

  let xml = '';
  let like = null;
  for (let i = 0; i < 4 && !like; i++) {
    await ffKey(deviceId, 93);
    await sleep(5000);
    xml = await ffDump(deviceId, 'post', true);
    like = ffFindLike(xml);
  }
  if (!like) throw new Error('No encontré el botón de Like en la publicación');

  const url = ffPageUrl(xml);
  if (url && !/\/status\//.test(url)) {
    throw new Error('No se abrió la publicación (url: ' + url + ')');
  }

  const before = ffAttr(like, 'text') || '';
  if (/Liked$/.test(before)) return { already: true, before };

  let c = ffCenter(like);
  await ffTap(deviceId, c.x, c.y);
  await sleep(4500);
  xml = await ffDump(deviceId, 'post2');
  like = ffFindLike(xml);
  let after = like ? ffAttr(like, 'text') : null;

  if (!after || !/Liked$/.test(after)) {
    // Un reintento por si el primer tap se perdió.
    if (like) {
      c = ffCenter(like);
      await ffTap(deviceId, c.x, c.y);
      await sleep(4500);
      xml = await ffDump(deviceId, 'post3');
      like = ffFindLike(xml);
      after = like ? ffAttr(like, 'text') : null;
    }
  }
  if (!after || !/Liked$/.test(after)) {
    // Última comprobación: si X suspendió la cuenta, el aviso puede haber
  // aparecido después del toque. Se omite en vez de contarla como fallo.
  const susFin = await ffCheckSuspension(deviceId, 'post_sus_fin');
  if (susFin) throw skipError(susFin.kind);
  throw new Error('X rechazó el Like (posible cuenta suspendida)');
  }
  return { already: false, before, after };
}

// Captura la pantalla en bruto (RGBA) para leer el color del corazon sin depender
// del arbol de accesibilidad, que en Firefox se queda congelado tras el scroll.
async function ffScreenshot(deviceId) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const r = await adb(['-s', deviceId, 'exec-out', 'screencap'], {
        encoding: 'buffer', maxBuffer: 40 * 1024 * 1024, timeout: 45000
      });
      if (r.stdout && r.stdout.length > 16) return r.stdout;
      lastErr = new Error('Captura de pantalla vacía');
    } catch (e) {
      lastErr = e;
    }
    await sleep(800);
  }
  throw lastErr || new Error('No pude capturar la pantalla');
}

// Detecta la barra de acciones de X por su patrón de 5 iconos:
// responder, repost, Like, guardar y compartir. Así no depende de una
// coordenada fija ni de que la publicación tenga una altura concreta.
// Devuelve el centro del corazón y si está rosa (Like ya dado).
function ffHeartState(buf) {
  if (!buf || buf.length < 16) throw new Error('Captura de pantalla vacía');
  const w = buf.readUInt32LE(0);
  const h = buf.readUInt32LE(4);
  const need = w * h * 4;
  const off = buf.length >= 16 + need ? 16 : 12;
  if (buf.length < off + need) throw new Error('Captura de pantalla no válida');

  const xs = [0.09, 0.29, 0.50, 0.70, 0.90].map(f => Math.round(w * f));
  const halfW = Math.max(10, Math.round(w * 0.026));
  const halfH = Math.max(10, Math.round(h * 0.012));
  const step = Math.max(1, Math.round(w / 540)); // 2 en pantallas de 1080 px
  const isGray = (r, g, b) =>
    Math.abs(r - 0x53) <= 22 && Math.abs(g - 0x64) <= 22 && Math.abs(b - 0x71) <= 22;
  const isPink = (r, g, b) => r >= 200 && g <= 100 && b >= 110 && b <= 190;
  // Si la cuenta ya reposteó o guardó la publicación, X pinta ese icono de
  // verde o azul. La barra es la misma: hay que reconocerla igual, o el Like
  // falla en cuanto el post tiene un repost previo.
  const isGreen = (r, g, b) => r <= 90 && g >= 150 && b >= 90 && b <= 170;
  const isBlue = (r, g, b) => r <= 90 && g >= 120 && g <= 180 && b >= 200;

  let best = null;
  const yStart = Math.max(halfH + 2, Math.round(h * 0.15));
  const yEnd = Math.min(h - halfH, Math.round(h * 0.92));
  for (let y = yStart; y <= yEnd; y += 2) {
    const counts = [0, 0, 0, 0, 0];
    for (let k = 0; k < 5; k++) {
      for (let yy = y - halfH; yy <= y + halfH; yy += step) {
        let p = off + (yy * w + xs[k] - halfW) * 4;
        for (let xx = xs[k] - halfW; xx <= xs[k] + halfW; xx += step, p += step * 4) {
          const r = buf[p], g = buf[p + 1], b = buf[p + 2];
          const ok = k === 2
            ? (isGray(r, g, b) || isPink(r, g, b))
            : (isGray(r, g, b) || isPink(r, g, b) || isGreen(r, g, b) || isBlue(r, g, b));
          if (ok) counts[k]++;
        }
      }
    }
    const min = Math.min(...counts);
    if (min < 60) continue; // los 5 iconos deben tener tinta
    const score = min + counts[2];
    if (!best || score > best.score) best = { y, counts, min, score };
  }

  if (!best) {
    return {
      found: false, liked: false, count: 0, pink: 0,
      x: Math.round(w / 2), y: Math.round(h / 2), w, h
    };
  }

  // El corazón está en la caja central. Solo se cuenta rosa ahí, no en el
  // contador ("447") ni en la imagen.
  let pink = 0;
  for (let yy = best.y - halfH; yy <= best.y + halfH; yy += step) {
    let p = off + (yy * w + xs[2] - halfW) * 4;
    for (let xx = xs[2] - halfW; xx <= xs[2] + halfW; xx += step, p += step * 4) {
      if (isPink(buf[p], buf[p + 1], buf[p + 2])) pink++;
    }
  }
  return {
    found: true,
    liked: pink >= 20,
    count: best.counts[2],
    pink,
    x: xs[2],
    y: best.y,
    w, h
  };
}

async function ffOpenPostPage(deviceId, postUrl) {
  let lastErr = null;
  for (let attempt = 1; attempt <= 2; attempt++) {
    throwIfStopped();
    await ffNavigate(deviceId, postUrl);
    await sleepStop(attempt === 1 ? 6500 : 9000);

    // Verificar la URL antes de desplazar: el árbol se congela al hacer scroll.
    const xml = await ffDump(deviceId, 'posturl' + attempt);
    const url = ffPageUrl(xml);
    if (!url || !/\/status\/\d+/.test(url)) {
      lastErr = new Error('No se abrió la publicación (url: ' + (url || 'desconocida') + ')');
      continue;
    }

    // Si la cuenta está suspendida, el aviso puede tapar la publicación y
    // hacer que nunca aparezca la barra de acciones. Se comprueba antes de
    // desplazar para clasificarlo como omitida, no como fallo.
    const sus = await ffCheckSuspension(deviceId, 'post_sus_early' + attempt);
    if (sus) throw skipError(sus.kind);

    // En Firefox Android, PAGE_DOWN y los swipes no desplazan esta vista;
    // DPAD_DOWN (keyevent 20) sí. Pero un aviso de Firefox (traducción, VPN,
    // sincronización) puede aparecer DESPUÉS de cargar y taparlo todo: se
    // revisa y se cierra cada pocas pulsaciones antes de seguir bajando.
    for (let i = 0; i < 30; i++) {
      throwIfStopped();
      if (i % 3 === 0) {
        try { await ffDumpNoPromo(deviceId, 'postloop' + i); } catch (e) { /* seguimos */ }
      }
      const buf = await ffScreenshot(deviceId);
      const st = ffHeartState(buf);
      if (st.found) return { url, state: st };
      await ffKey(deviceId, 20);
      await sleepStop(700);
    }
    lastErr = new Error('No pude llegar a la barra de acciones de la publicación');
  }
  throw lastErr || new Error('No pude abrir la publicación');
}

// El corazón con Like es rosa X (#F91880). Se cuenta solo en la franja
// central, donde vive el corazón: gris da 0, rosa da cientos.
function ffPinkLike(buf) {
  if (!buf || buf.length < 16) return 0;
  const w = buf.readUInt32LE(0), h = buf.readUInt32LE(4);
  const need = w * h * 4;
  const off = buf.length >= 16 + need ? 16 : 12;
  const x0 = Math.round(w * 0.44), x1 = Math.round(w * 0.58);
  const y0 = Math.round(h * 0.10), y1 = Math.round(h * 0.90);
  let n = 0;
  for (let y = y0; y < y1; y += 2) {
    for (let x = x0; x < x1; x += 2) {
      const p = off + (y * w + x) * 4;
      const r = buf[p], g = buf[p + 1], b = buf[p + 2];
      if (r >= 230 && g <= 60 && b >= 110 && b <= 160) n++;
    }
  }
  return n;
}

// Sube al principio de la página (la recarga puede conservar el scroll).
async function ffScrollTop(deviceId) {
  // Volver arriba con pocos gestos amplios, no con 35 teclas seguidas.
  for (let i = 0; i < 6; i++) {
    await ffAdb(deviceId, ['shell', 'input', 'swipe', '540', '700', '540', '1800', '450']);
    await sleepStop(300 + Math.floor(Math.random() * 400));
  }
  for (let i = 0; i < 3; i++) {
    await ffKey(deviceId, 19);
    await sleep(150);
  }
}

// El arbol de Firefox fusiona la fila de acciones en el texto del post:
// "4 reposts, 29 likes, Liked, 1 bookmark, 160 views". Ese "Liked" es la
// senal fiable del estado, incluso cuando la cuenta ya tenia el Like.
function ffLikeState(xml) {
  const t = ffNodes(xml).map(n => ffAttr(n, 'text') || '').join(' ');
  if (/\blikes?\s*,\s*liked\b/i.test(t) || /\bme gusta\s*,\s*me gusta\b/i.test(t)) {
    const c = /(\d[\d.,]*)\s+(?:likes?|me gusta)/i.exec(t);
    return { state: 'liked', likes: c ? Number(c[1].replace(/[.,]/g, '')) : null };
  }
  const m = /(\d[\d.,]*)\s+(?:likes?|me gusta)\s*,\s*([^,]{1,24})/i.exec(t);
  if (m) {
    const next = m[2].trim();
    if (/^\d/.test(next)) return { state: 'unliked', likes: Number(m[1].replace(/[.,]/g, '')) };
  }
  return { state: 'unknown', likes: null };
}

function ffLikeCount(xml) {
  const t = ffNodes(xml).map(n => ffText(n)).join('\n');
  const m = /([\d.,]+)\s+repl(?:y|ies),.*?([\d.,]+)\s+reposts?,.*?([\d.,]+)\s+likes?/i.exec(t)
    || /([\d.,]+)\s+respuestas?,.*?([\d.,]+)\s+reposts?,.*?([\d.,]+)\s+(?:me gusta|likes?)/i.exec(t);
  if (m) return Number(m[3].replace(/[.,]/g, ''));
  // Respaldo: buscar "N likes" / "N me gusta" en cualquier nodo.
  const all = [...t.matchAll(/([\d.,]+)\s+(?:likes?|me gusta)/gi)]
    .map(x => Number(x[1].replace(/[.,]/g, '')))
    .filter(n => Number.isFinite(n) && n >= 0);
  return all.length ? Math.max(...all) : null;
}

// Baja desde la posición actual buscando el corazón rosa. Solo lectura.
async function ffLikedA11y(deviceId, tag) {
  try {
    const xml = await ffDump(deviceId, tag || 'likea11y');
    const like = ffFindLike(xml);
    return !!(like && /Liked$/.test((ffAttr(like, 'text') || '').trim()));
  } catch (e) {
    return false;
  }
}

async function ffFindPinkLike(deviceId, maxSteps) {
  // Acotado: no más de 12 pasos. Alterna swipe/tecla, pausas variables y
  // algún retroceso para no dejar un patrón mecánico.
  const limit = Math.min(maxSteps || 10, 12);
  for (let i = 0; i < limit; i++) {
    throwIfStopped();
    if (i % 2 === 0) {
      let pink = 0;
      try {
        pink = ffPinkLike(await ffScreenshot(deviceId));
      } catch (e) {
        // Un cuadro perdido no debe tumbar la cuenta.
        await sleep(700);
        continue;
      }
      if (pink >= 150) return { liked: true, pink };
    }
    if (i < limit - 1) {
      if (Math.random() < 0.15) {
        await ffKey(deviceId, 19); // un poco arriba
        await sleepStop(400 + Math.floor(Math.random() * 500));
      }
      if (Math.random() < 0.6) {
        await ffAdb(deviceId, ['shell', 'input', 'swipe', '540', '1500', '540', '850', '500']);
      } else {
        await ffKey(deviceId, 20);
      }
      await sleepStop(900 + Math.floor(Math.random() * 1300));
    }
  }
  return { liked: false, pink: 0 };
}

async function ffFindHeart(deviceId, maxSteps) {
  const limit = Math.min(maxSteps || 16, 20);
  for (let i = 0; i < limit; i++) {
    throwIfStopped();
    let st = null;
    try { st = ffHeartState(await ffScreenshot(deviceId)); } catch (e) { await sleep(700); }
    if (st && st.found) return st;
    if (i < limit - 1) {
      if (Math.random() < 0.15) {
        await ffKey(deviceId, 19);
        await sleepStop(400 + Math.floor(Math.random() * 500));
      }
      if (Math.random() < 0.6) {
        await ffAdb(deviceId, ['shell', 'input', 'swipe', '540', '1500', '540', '850', '500']);
      } else {
        await ffKey(deviceId, 20);
      }
      await sleepStop(900 + Math.floor(Math.random() * 1300));
    }
  }
  return { found: false, liked: false, pink: 0, x: 0, y: 0 };
}

async function ffLikePostVisual(deviceId, postUrl) {
  // La lectura del contador y el atajo 'l' no necesitan scroll: el arbol de
  // accesibilidad y X funcionan igual. Se quita el scroll para ganar tiempo.
  const open = async () => {
    await ffNavigate(deviceId, postUrl);
    // 5 s: con menos, algunos equipos leen la pagina a medias y el Like sale
    // "sin verificar" (no se puede confirmar). Los sondeos de abajo cubren
    // el caso lento sin alargar siempre.
    await sleepStop(5000);
  };

  await open();
  let xml = await ffDump(deviceId, 'post_before');
  let st = ffLikeState(xml);
  for (let i = 0; i < 2 && st.state === 'unknown'; i++) {
    await sleepStop(900);
    xml = await ffDump(deviceId, 'post_wait' + i);
    st = ffLikeState(xml);
  }
  const before = st.likes;
  if (st.state === 'liked') {
    return { already: true, before: 'likes ' + before, url: postUrl };
  }

  // Toque en el borde izquierdo: da foco al contenido sin abrir nada.
  // Sin foco, la tecla 'l' se queda en la barra del navegador.
  // Un swipe corto enfoca el contenido sin abrir enlaces: un toque sobre un
  // tuit citado o una imagen puede navegar y dar Like al post equivocado.
  await ffAdb(deviceId, ['shell', 'input', 'swipe', '10', '900', '10', '820', '180']);
  await sleepStop(500);

  for (let attempt = 1; attempt <= 2; attempt++) {
    await ffAdb(deviceId, ['shell', 'input', 'text', 'l']);
    await sleepStop(2000);
    xml = await ffDump(deviceId, 'post_like' + attempt);
    st = ffLikeState(xml);
    if (st.state === 'liked') {
      return { already: false, after: `likes ${before}->${st.likes}`, url: postUrl };
    }
    if (before != null && st.likes === before + 1) {
      return { already: false, after: `likes ${before}->${st.likes}`, url: postUrl };
    }
    // Si no se puede confirmar el estado, no se arriesga otro toque (podria
    // quitar el Like ya dado). Solo se reintenta cuando consta sin Like.
    if (st.state !== 'unliked') break;
    // Un swipe corto enfoca el contenido sin abrir enlaces: un toque sobre un
  // tuit citado o una imagen puede navegar y dar Like al post equivocado.
  await ffAdb(deviceId, ['shell', 'input', 'swipe', '10', '900', '10', '820', '180']);
    await sleepStop(400);
  }

  // Respaldo: localizar el corazón y tocarlo.
  let h = await ffFindHeart(deviceId, 4);
  if (h.found && !h.liked) {
    await ffTap(deviceId, h.x, h.y);
    await sleepStop(2200);
    if (await ffLikedA11y(deviceId, 'likea11y_aftertap')) {
      return { already: false, after: 'Liked (accesibilidad)', url: postUrl };
    }
    h = await ffFindHeart(deviceId, 6);
    if (h.found && h.liked) {
      return { already: false, after: `corazón rosa (${h.pink} px)`, url: postUrl };
    }
    const late = ffLikeCount(await ffDump(deviceId, 'post_after3'));
    if (before != null && late === before + 1) {
      return { already: false, after: `likes ${before}->${late}`, url: postUrl };
    }
  }
  // Si el post correcto está abierto y el atajo ya se envió, el contador
  // puede no estar disponible o venir enmascarado por otros equipos.
  return { unverified: true, after: 'Like sin verificar', url: postUrl };
}

module.exports = {
  ffOpenLatestPost, ffLikePost, ffScreenshot, ffHeartState, ffOpenPostPage,
  ffPinkLike, ffScrollTop, ffFindPinkLike, ffFindHeart, ffLikeCount, ffLikedA11y,
  ffLikePostVisual
};
