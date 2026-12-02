'use strict';

// Facebook: abrir la publicación, leer el estado y aplicar una reacción.
// Soporta la interfaz en inglés y en español.

const ui = require('./ui');
const { sleep } = require('../core/util');
const { adb } = require('../core/adb');

const REACTIONS = ['Like', 'Love', 'Care', 'Haha', 'Wow', 'Sad', 'Angry'];
const REACTION_RE = /^(Like|Love|Care|Haha|Wow|Sad|Angry) button(,|\.)/i;
const COMMENT_RE = /^(Comment|Comentar)$/i;
const REACT_BUTTON_RE = /^(Reaccionar|React)$/i;

const ES_LABEL = {
  Like: 'Me gusta',
  Love: 'Me encanta',
  Care: 'Me importa',
  Haha: 'Me divierte',
  Wow: 'Me asombra',
  Sad: 'Me entristece',
  Angry: 'Me enoja'
};

function plain(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DOCK_ES = new Map(Object.entries(ES_LABEL).map(([k, v]) => [plain(v), k]));

function normalizeReaction(value) {
  const v = String(value || 'like').toLowerCase();
  const found = REACTIONS.find(r => r.toLowerCase() === v);
  return found || 'Like';
}

function isReactionButton(node) {
  return ui.clickable(node) && REACTION_RE.test(ui.desc(node));
}

function isReactButton(node) {
  return ui.clickable(node) && REACT_BUTTON_RE.test(ui.label(node));
}

function isCommentButton(node) {
  if (!ui.clickable(node)) return false;
  return COMMENT_RE.test(ui.label(node)) || COMMENT_RE.test(ui.text(node));
}

function reactionState(node) {
  const d = ui.desc(node);
  const m = REACTION_RE.exec(d);
  if (m && /button,\s*pressed/i.test(d)) return m[1];
  const es = /Botón\s+"?(Me gusta|Me encanta|Me importa|Me divierte|Me asombra|Me entristece|Me enoja)"?[,.]?\s*presionado/i.exec(d);
  if (es) {
    const key = plain(es[1]);
    for (const [k, v] of Object.entries(ES_LABEL)) {
      if (plain(v) === key) return k;
    }
  }
  return null;
}

function authorFromLabel(label) {
  const l = String(label || '');
  let m = /^More options for (.+?)[’']s post$/i.exec(l);
  if (m) return m[1];
  m = /^Más opciones para la publicación de (.+)$/i.exec(l);
  if (m) return m[1].trim();
  m = /^Publicación de (.+)$/i.exec(l);
  if (m) return m[1].trim();
  m = /^Post by (.+)$/i.exec(l);
  if (m) return m[1].trim();
  return '';
}

// En español el botón de reacción no tiene etiqueta: es el botón
// inmediatamente a la izquierda de "Comentar".
// Boton de Like: el que esta inmediatamente a la izquierda de "Comentar".
// No depende del texto del post ni del idioma, y funciona igual en cualquier
// cuenta o modelo de telefono.
// Ancla del post por texto (o autor). Sin ancla NO se toca nada: asi nunca
// se da Like a una publicacion distinta que aparezca en el feed.
function findAnchorNode(xml, expectedText, expectedAuthor) {
  const wantText = plain(expectedText).slice(0, 40);
  const wantAuthor = plain(expectedAuthor);
  let byAuthor = null;
  for (const n of ui.nodes(xml)) {
    const b = ui.bounds(n);
    if (!b) continue;
    const lab = plain(ui.label(n));
    if (wantText && lab.includes(wantText)) return n;
    if (!byAuthor && wantAuthor && lab === wantAuthor) byAuthor = n;
  }
  return byAuthor;
}

function findLikeButton(xml, size, minY) {
  const list = ui.nodes(xml);
  const w = size && size.w ? size.w : 0;
  const h = size && size.h ? size.h : 0;
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const lab = (ui.desc(n) + ' ' + ui.label(n)).trim();
    if (!/^(Comentar|Comment)\b/i.test(lab)) continue;
    const b = ui.bounds(n);
    if (!b) continue;
    if (h && (b.y1 < h * 0.12 || b.y2 > h * 0.999)) continue;
    if (minY != null && b.y1 < minY - 40) continue;
    const left = buttonLeftOfComment(list, i);
    if (left) return { button: left, comment: n, bounds: ui.bounds(left) };
    // Respaldo: usar el ancho del boton de comentar para calcular el de Like.
    if (w) {
      const bw = b.x2 - b.x1;
      const guess = { x1: b.x1 - bw, y1: b.y1, x2: b.x1, y2: b.y2 };
      if (guess.x1 >= 0) {
        const fake = { x1: guess.x1, y1: guess.y1, x2: guess.x2, y2: guess.y2 };
        return { button: null, comment: n, bounds: fake };
      }
    }
  }
  return { button: null, comment: null, bounds: null };
}

function buttonLeftOfComment(list, commentIndex) {
  const comment = list[commentIndex];
  const b = ui.bounds(comment);
  if (!b) return null;

  let best = null;
  let bestX = -1;
  for (let i = commentIndex - 6; i <= commentIndex + 6; i++) {
    if (i < 0 || i >= list.length) continue;
    const n = list[i];
    if (n === comment || !ui.clickable(n)) continue;
    if (ui.attr(n, 'class') !== 'android.widget.Button') continue;
    const nb = ui.bounds(n);
    if (!nb) continue;
    if (Math.abs(nb.y1 - b.y1) > 8 || Math.abs(nb.y2 - b.y2) > 8) continue;
    if (nb.x2 > b.x1 + 8) continue;
    if (nb.x2 > bestX) { bestX = nb.x2; best = n; }
  }
  return best;
}

function targetInfo(xml, expectedAuthor, expectedText) {
  const wantAuthor = plain(expectedAuthor);
  const wantText = plain(expectedText);
  const list = ui.nodes(xml);

  // 1) Por texto de la publicación: no reaccionar a otro post.
  if (wantText) {
    const needle = wantText.slice(0, 40);
    const idx = list.findIndex(n => plain(ui.label(n)).includes(needle));
    if (idx >= 0) {
      let author = '';
      for (let i = 0; i <= idx; i++) {
        const a = authorFromLabel(ui.label(list[i]));
        if (a) author = a;
      }
      for (let i = idx; i < list.length && i < idx + 60; i++) {
        if (isReactionButton(list[i])) return { button: list[i], author: author || String(expectedAuthor || '') };
        if (isCommentButton(list[i])) {
          const left = buttonLeftOfComment(list, i);
          if (left) return { button: left, author: author || String(expectedAuthor || ''), unlabeled: true };
        }
      }
    }
    return { button: null, author: '', first: null, firstAuthor: '' };
  }

  // 2) Sin texto: por autor o, si no hay autor, el primer botón.
  const authorSeen = !!wantAuthor && list.some(n => plain(ui.label(n)).includes(wantAuthor));
  let author = '';
  let firstButton = null;
  let firstAuthor = '';
  for (let i = 0; i < list.length; i++) {
    const n = list[i];
    const a = authorFromLabel(ui.label(n));
    if (a) author = a;
    if (isReactionButton(n)) {
      if (!firstButton) { firstButton = n; firstAuthor = author; }
      if (!wantAuthor || plain(author) === wantAuthor || (authorSeen && !author)) {
        return { button: n, author: author || (authorSeen ? String(expectedAuthor || '') : ''), first: firstButton, firstAuthor };
      }
    }
    if (isCommentButton(n)) {
      const left = buttonLeftOfComment(list, i);
      if (left) {
        if (!firstButton) { firstButton = left; firstAuthor = author; }
        if (!wantAuthor || plain(author) === wantAuthor || (authorSeen && !author)) {
          return { button: left, author: author || (authorSeen ? String(expectedAuthor || '') : ''), first: firstButton, firstAuthor, unlabeled: true };
        }
      }
    }
  }
  return {
    button: wantAuthor ? null : firstButton,
    author: wantAuthor ? '' : firstAuthor,
    first: firstButton,
    firstAuthor
  };
}

// El boton de Like no expone estado en es-MX: se verifica por el color azul
// del icono (#1877F2). Funciona con cualquier cuenta, pagina o idioma.
async function likeIsBlue(deviceId, b) {
  if (!b) return null;
  try {
    const r = await adb(['-s', deviceId, 'exec-out', 'screencap'], {
      encoding: 'buffer', maxBuffer: 40 * 1024 * 1024, timeout: 45000
    });
    const buf = r.stdout;
    if (!buf || buf.length < 64) return null;
    const w = buf.readUInt32LE(0);
    const h = buf.readUInt32LE(4);
    const need = w * h * 4;
    const off = buf.length >= 16 + need ? 16 : 12;
    if (buf.length < off + need) return null;
    const x1 = Math.max(0, Math.round(b.x1));
    const y1 = Math.max(0, Math.round(b.y1));
    const x2 = Math.min(w, Math.round(b.x2));
    const y2 = Math.min(h, Math.round(b.y2));
    let blue = 0;
    let tot = 0;
    for (let y = y1; y < y2; y += 2) {
      for (let x = x1; x < x2; x += 2) {
        const q = off + (y * w + x) * 4;
        const rr = buf[q], gg = buf[q + 1], bb = buf[q + 2];
        tot++;
        if (bb > 200 && rr < 60 && gg > 100 && gg < 170) blue++;
      }
    }
    return tot ? blue / tot : null;
  } catch (e) {
    return null;
  }
}

function reactionFromText(xml) {
  const all = ui.texts(xml).join('\n');
  const m = /(?:Reaccionaste|You reacted)[:\s]+([^\n,]+)/i.exec(all);
  if (!m) return null;
  const v = plain(m[1]);
  const map = {
    'me gusta': 'Like', 'me encanta': 'Love', 'me importa': 'Care',
    'me divierte': 'Haha', 'me asombra': 'Wow', 'me entristece': 'Sad', 'me enoja': 'Angry',
    like: 'Like', love: 'Love', care: 'Care', haha: 'Haha', wow: 'Wow', sad: 'Sad', angry: 'Angry'
  };
  return map[v] || null;
}

function dockReactions(xml) {
  const out = new Map();
  for (const n of ui.nodes(xml)) {
    const d = ui.desc(n);
    if (!d || !ui.clickable(n)) continue;
    const en = REACTIONS.find(r => r === d);
    if (en) { out.set(en, n); continue; }
    const es = DOCK_ES.get(plain(d));
    if (es) out.set(es, n);
  }
  return out;
}

function firstActionButton(xml) {
  const list = ui.nodes(xml);
  let author = '';
  // Primero el botón real de reacción (etiquetado o a la izquierda de
  // "Comentar"); "Reaccionar" suele ser el contador y abre otra pantalla.
  for (let i = 0; i < list.length; i++) {
    const a = authorFromLabel(ui.label(list[i]));
    if (a) author = a;
    if (isReactionButton(list[i])) return { button: list[i], unlabeled: false, react: false, author };
    if (isCommentButton(list[i])) {
      const left = buttonLeftOfComment(list, i);
      if (left) return { button: left, unlabeled: true, react: false, author };
    }
  }
  for (let i = 0; i < list.length; i++) {
    if (isReactButton(list[i])) return { button: list[i], unlabeled: false, react: true, author };
  }
  return { button: null, unlabeled: false, react: false, author: '' };
}

function displaySize(xml) {
  const root = /<node[^>]*bounds="\[0,0\]\[(\d+),(\d+)\]"/.exec(String(xml || ''));
  if (!root) return null;
  const rot = /<hierarchy[^>]*rotation="(\d)"/.exec(xml);
  return { w: Number(root[1]), h: Number(root[2]), rotation: rot ? Number(rot[1]) : 0 };
}

function visibleButton(node, xml) {
  const dim = displaySize(xml);
  const c = ui.center(node);
  if (!dim || !c) return false;
  return c.x >= 0 && c.x <= dim.w && c.y >= 0 && c.y <= dim.h;
}

function pickTarget(xml, expectedAuthor, expectedText) {
  const t = targetInfo(xml, expectedAuthor, expectedText);
  if (t.button && visibleButton(t.button, xml)) return t;

  if (expectedAuthor) {
    const byAuthor = targetInfo(xml, expectedAuthor, '');
    if (byAuthor.button && visibleButton(byAuthor.button, xml)) return byAuthor;
  }

  const first = firstActionButton(xml);
  if (first.button && visibleButton(first.button, xml)) {
    if (first.react || (!expectedText && !expectedAuthor)) {
      return { button: first.button, author: first.author || expectedAuthor || '', unlabeled: first.unlabeled, react: !!first.react };
    }
  }
  return { button: null, author: '' };
}

async function dismissOverlays(deviceId) {
  const xml = await ui.dump(deviceId, 'pre-post');
  const overlay = ui.find(xml, n => /^(Dismiss|Cancel|Cancelar)$/i.test(ui.label(n))) ||
    ui.find(xml, n => /^(other accounts|otras cuentas|create facebook page|crear página de facebook)$/i.test(ui.label(n)));
  if (overlay) {
    await ui.back(deviceId);
    await sleep(800);
  }
}

async function revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText) {
  const fg = await ui.foreground(deviceId);
  if (!/ImmersiveActivity|MediaGallery/i.test(fg.activity)) return null;
  const dim = displaySize(xml) || await ui.screenSize(deviceId);
  const gallery = /MediaGallery/i.test(fg.activity);

  if (gallery) {
    // En el álbum, tocar muestra u oculta controles. Nunca deslizar:
    // el swipe cambia de foto o cierra la galería.
    for (let i = 0; i < 4; i++) {
      await ui.tap(deviceId, dim.w / 2, dim.h * 0.5);
      await sleep(1400);
      const after = await ui.dump(deviceId, 'post-immersive' + i);
      const t = pickTarget(after, expectedAuthor, expectedText);
      if (t.button) return { xml: after, target: t };
    }
    return null;
  }

  // Reel/visor: un toque muestra controles sin cambiar de Reel.
  await ui.tap(deviceId, dim.w / 2, dim.h * 0.5);
  await sleep(1500);
  let after = await ui.dump(deviceId, 'post-immersive');
  let t = pickTarget(after, expectedAuthor, expectedText);
  if (t.button) return { xml: after, target: t };
  return null;
}

async function openPost(deviceId, url, expectedAuthor, expectedText) {
  await ui.dismissSystemDialog(deviceId);
  await dismissOverlays(deviceId);
  await ui.launchUrl(deviceId, url);
  await sleep(11000);
  await ui.dismissSystemDialog(deviceId);

  let xml = await ui.dump(deviceId, 'post');
  let target = pickTarget(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  // Si el enlace abrió el feed, tocar el texto del post para abrir la
  // publicación completa y que aparezca su barra de reacción.
  if (expectedText) {
    const needle = plain(expectedText).slice(0, 30);
    const node = ui.find(xml, n => plain(ui.label(n)).includes(needle) && ui.clickable(n));
    if (node) {
      await ui.tapNode(deviceId, node);
      await sleep(2500);
      const after = await ui.dump(deviceId, 'post-open');
      const t = pickTarget(after, expectedAuthor, expectedText);
      if (t.button) return { xml: after, target: t };
      xml = after;
    }
  }

  const immersive = await revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText);
  if (immersive) return immersive;

  await ui.closeImmersive(deviceId);
  await ui.launchUrl(deviceId, url);
  await sleep(9000);
  await ui.dismissSystemDialog(deviceId);
  xml = await ui.dump(deviceId, 'post2');
  target = pickTarget(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  const immersive2 = await revealImmersiveBar(deviceId, xml, expectedAuthor, expectedText);
  if (immersive2) return immersive2;

  await ui.closeImmersive(deviceId);

  // Desplazar usando el tamaño real del dump (puede estar en horizontal).
  const dim = displaySize(xml) || await ui.screenSize(deviceId);
  // Pasos cortos y lentos: un gesto largo provoca inercia y puede
  // saltarse la barra de reacción del post.
  for (let i = 0; i < 10; i++) {
    await ui.swipe(deviceId, dim.w / 2, dim.h * 0.74, dim.w / 2, dim.h * 0.56, 650);
    await sleep(1200);
    xml = await ui.dump(deviceId, 'post-scroll');
    target = pickTarget(xml, expectedAuthor, expectedText);
    if (target.button) return { xml, target };
  }
  return { xml, target: { button: null, author: '' } };
}

// Like fiable: ubica la barra por "Comentar", mide el icono en el mismo
// instante y confirma por color. Sirve para cualquier cuenta o telefono.
// Localiza el Like de la publicacion cuyo menu "Mas opciones..." pertenece al
// autor esperado. Ese menu es unico por post y trae el nombre del autor, asi
// que no se puede confundir con un anuncio ni con otro post del feed.
function findLikeByAuthor(xml, author, expectedText, size) {
  const want = plain(author);
  if (!want) return null;
  const list = ui.nodes(xml);
  const wantText = plain(expectedText).slice(0, 40);
  for (let i = 0; i < list.length; i++) {
    const lab = ui.label(list[i]);
    const a = authorFromLabel(lab);
    if (!a || plain(a) !== want) continue;
    const mb = ui.bounds(list[i]);
    if (!mb) continue;
    let textOk = !wantText;
    for (let k = i + 1; k < list.length; k++) {
      const kb = ui.bounds(list[k]);
      if (!kb) continue;
      if (kb.y1 < mb.y1) continue;
      if (kb.y1 - mb.y1 > 1800) break;
      if (!textOk && plain(ui.label(list[k])).includes(wantText)) textOk = true;
      const l2 = (ui.desc(list[k]) + ' ' + ui.label(list[k])).trim();
      if (!/^(Comentar|Comment)\b/i.test(l2)) continue;
      const cb = ui.bounds(list[k]);
      if (!cb || cb.y1 < mb.y2) continue;
      if (size && size.h && (cb.y1 < size.h * 0.05 || cb.y2 > size.h * 0.999)) continue;
      const left = buttonLeftOfComment(list, k);
      if (left) {
        return { bounds: ui.bounds(left), comment: list[k], marker: list[i], textOk };
      }
    }
  }
  return null;
}

async function applyLikeReliable(deviceId, postUrl, expectedAuthor, expectedText) {
  const author = String(expectedAuthor || '');
  const xml0 = await ui.dump(deviceId, 'like-pre');
  const b0 = ui.detectBlock(xml0);
  if (b0) return { status: 'skip', reaction: 'Like', author, detail: b0.text, block: b0.kind };

  for (let attempt = 1; attempt <= 3; attempt++) {
    await ui.launchUrl(deviceId, postUrl);

    // 1) Esperar a que el post aparezca (sondeo, sin espera fija).
    let xml = null;
    let size = null;
    let anchor = null;
    for (let k = 0; k < 9 && !anchor; k++) {
      await sleep(2200);
      await ui.dismissSystemDialog(deviceId);
      xml = await ui.dump(deviceId, 'like-open' + attempt + '-' + k);
      size = displaySize(xml) || await ui.screenSize(deviceId);
      const blockK = ui.detectBlock(xml);
      if (blockK) return { status: 'skip', reaction: 'Like', author, detail: blockK.text, block: blockK.kind };
      anchor = findAnchorNode(xml, expectedText, author);
    }
    if (!anchor) continue; // no se ve el post: se reabre el enlace

    // 2) Bajar hasta que la barra de acciones quede visible. Si el ancla del
    // autor ya salio de pantalla (posts con album), se toma la primera barra
    // visible: es la del mismo post porque venimos de su encabezado.
    let found = null;
    let sawAnchor = false;
    for (let s = 0; s < 8 && !found; s++) {
      if (findAnchorNode(xml, expectedText, author)) sawAnchor = true;
      found = findLikeByAuthor(xml, author, expectedText, size);
      if (!found && sawAnchor) {
        const fb = findLikeButton(xml, size, 0);
        if (fb && fb.bounds) found = { bounds: fb.bounds };
      }
      if (found) break;
      await ui.swipe(deviceId, size.w / 2, size.h * 0.78, size.w / 2, size.h * 0.42, 380);
      await sleep(800);
      xml = await ui.dump(deviceId, 'like-scroll' + attempt + '-' + s);
      size = displaySize(xml) || size;
    }
    if (!found) continue;

    const blue0 = await likeIsBlue(deviceId, found.bounds);
    if (blue0 != null && blue0 > 0.04) {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
    }

    const cx = (found.bounds.x1 + found.bounds.x2) / 2;
    const cy = (found.bounds.y1 + found.bounds.y2) / 2;
    await ui.tap(deviceId, cx, cy);
    await sleep(2600);

    const after = await ui.dump(deviceId, 'like-check');
    const byAuthor2 = findLikeByAuthor(after, author, expectedText, size);
    let target2 = byAuthor2;
    if (!target2) {
      // El ancla ya salio de pantalla tras bajar: se usa la barra visible.
      const fb2 = findLikeButton(after, size, 0);
      if (fb2 && fb2.bounds) target2 = { bounds: fb2.bounds };
    }
    if (target2) {
      const blue1 = await likeIsBlue(deviceId, target2.bounds);
      if (blue1 != null && blue1 > 0.04) {
        return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (icono azul)' };
      }
    }
    if (reactionFromText(after) === 'Like') {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada' };
    }
  }
  return { status: 'unverified', reaction: 'Like', author, detail: 'Like no confirmada' };
}

// Reels y videos: el Like es el pulgar sobre el contador de reacciones.
// Se verifica por el color azul del icono y por el contador.
function reelCount(xml) {
  const m = /(\d[\d.,]*)\s+(?:reacciones?|reactions?)/i.exec(ui.texts(xml).join(' '));
  return m ? Number(m[1].replace(/[.,]/g, '')) : null;
}

async function applyReelLike(deviceId, postUrl, expectedAuthor) {
  const author = String(expectedAuthor || '');
  for (let attempt = 1; attempt <= 3; attempt++) {
    await ui.launchUrl(deviceId, postUrl);
    await sleep(6000);
    await ui.dismissSystemDialog(deviceId);
    let xml = null;
    let node = null;
    for (let k = 0; k < 6 && !node; k++) {
      await sleep(1800);
      xml = await ui.dump(deviceId, 'reel-' + attempt + '-' + k);
      node = ui.find(xml, n =>
        /reacciones?|reactions?/i.test(ui.desc(n) + ' ' + ui.text(n)) && !!ui.bounds(n));
    }
    if (!node) continue;
    const b = ui.bounds(node);
    const icon = { x1: b.x1, y1: Math.max(0, b.y1 - 120), x2: b.x2, y2: Math.max(1, b.y1 - 10) };
    const blue0 = await likeIsBlue(deviceId, icon);
    if (blue0 != null && blue0 > 0.05) {
      return { status: 'already', reaction: 'Like', author, detail: 'ya tenia Like (icono azul)' };
    }
    const before = reelCount(xml);
    await ui.tap(deviceId, Math.round((b.x1 + b.x2) / 2), b.y1 - 55);
    await sleep(2600);
    const blue1 = await likeIsBlue(deviceId, icon);
    if (blue1 != null && blue1 > 0.05) {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (icono azul)' };
    }
    const after = reelCount(await ui.dump(deviceId, 'reel-check' + attempt));
    if (before != null && after === before + 1) {
      return { status: 'ok', reaction: 'Like', author, detail: 'Like aplicada (' + before + '->' + after + ')' };
    }
  }
  return { status: 'unverified', reaction: 'Like', author, detail: 'Like no confirmada' };
}

async function applyReaction(deviceId, postUrl, reactionName, expectedAuthor, expectedText) {
  const reaction = normalizeReaction(reactionName);
  if (reaction === 'Like' && /\/reel\/|fb\.watch|\/videos\/|share\/[rv]\//i.test(postUrl)) {
    return applyReelLike(deviceId, postUrl, expectedAuthor);
  }
  if (reaction === 'Like') return applyLikeReliable(deviceId, postUrl, expectedAuthor, expectedText);
  const { xml, target } = await openPost(deviceId, postUrl, expectedAuthor, expectedText);

  if (!target.button) {
    const block = ui.detectBlock(xml);
    if (block) return { status: 'skip', reaction, author: '', detail: block.text, block: block.kind };
    const who = expectedAuthor ? ` de ${expectedAuthor}` : '';
    return { status: 'fail', reaction, author: '', detail: `No encontré el botón de reacción${who}` };
  }

  const author = target.author || '';
  const btnBounds = ui.bounds(target.button);
  // Si el icono ya esta azul, la cuenta ya tenia el Like puesto.
  if (reaction === 'Like') {
    await sleep(1200);
    const blue0 = await likeIsBlue(deviceId, btnBounds);
    if (blue0 != null && blue0 > 0.04) {
      return { status: 'already', reaction, author, detail: 'ya tenia ' + reaction + ' (icono azul)' };
    }
  }
  const prior = reactionFromText(xml);
  if (prior === reaction) {
    return { status: 'already', reaction, author, detail: `ya tenía ${reaction}` };
  }
  const state = reactionState(target.button);
  if (state === reaction) {
    return { status: 'already', reaction, author, detail: `ya tenía ${reaction}` };
  }

  let lastError = '';
  for (let attempt = 1; attempt <= 2; attempt++) {
    await ui.longPressNode(deviceId, target.button, 900);
    await sleep(1500);
    const dockXml = await ui.dump(deviceId, 'dock');
    const dock = dockReactions(dockXml);
    if (!dock.size) {
      // Para Like no hace falta el menú: el post ya está anclado por
      // autor/texto, así que un toque en su botón aplica la reacción.
      if (reaction === 'Like') {
        await ui.tapNode(deviceId, target.button);
        await sleep(2500);
        if (reaction === 'Like') {
          const blue1 = await likeIsBlue(deviceId, btnBounds);
          if (blue1 != null && blue1 > 0.04) {
            return { status: 'ok', reaction, author, detail: reaction + ' aplicada (icono azul)' };
          }
        }
        const afterTap = await ui.dump(deviceId, 'after-tap');
        const textTap = reactionFromText(afterTap);
        const infoTap = targetInfo(afterTap, author, expectedText);
        let btnTap = infoTap.button;
        if (!btnTap) btnTap = firstActionButton(afterTap).button;
        const stateTap = btnTap ? reactionState(btnTap) : null;
        if (textTap === reaction || stateTap === reaction) {
          return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
        }
        return { status: 'unverified', reaction, author, detail: reaction + ' aplicada (sin verificación de estado)' };
      }
      lastError = 'No se abrió el selector de reacciones';
      await sleep(600);
      continue;
    }
    const option = dock.get(reaction);
    if (!option) {
      lastError = `La reacción ${reaction} no está en el selector`;
      await ui.back(deviceId);
      await sleep(600);
      continue;
    }
    await ui.tapNode(deviceId, option);
    await sleep(2200);
    if (reaction === 'Like') {
      const blue2 = await likeIsBlue(deviceId, btnBounds);
      if (blue2 != null && blue2 > 0.04) {
        return { status: 'ok', reaction, author, detail: reaction + ' aplicada (icono azul)' };
      }
    }
    const after = await ui.dump(deviceId, 'after-react');
    const textState = reactionFromText(after);
    if (textState === reaction) {
      return { status: 'ok', reaction, author, detail: reaction + ' aplicada' };
    }
    const now = targetInfo(after, author, expectedText);
    let nowButton = now.button;
    if (!nowButton) nowButton = firstActionButton(after).button;
    const nowState = nowButton ? reactionState(nowButton) : null;
    if (nowState === reaction) {
      return { status: 'ok', reaction, author, detail: `${reaction} aplicada` };
    }
    if (!nowState && nowButton) {
      // Interfaz en español: el botón no expone estado; se aplicó la reacción.
      return { status: 'unverified', reaction, author, detail: `${reaction} aplicada (sin verificación de estado)` };
    }
    lastError = 'No se pudo verificar la reacción';
    target.button = nowButton || target.button;
    await sleep(700);
  }

  return { status: 'fail', reaction, author, detail: lastError || 'No se pudo aplicar la reacción' };
}

module.exports = {
  REACTIONS,
  ES_LABEL,
  normalizeReaction,
  isReactionButton,
  reactionState,
  targetInfo,
  openPost,
  applyReaction
};

