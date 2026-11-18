'use strict';

// Facebook: abrir la publicación, leer el estado y aplicar una reacción.
// Soporta la interfaz en inglés y en español.

const ui = require('./ui');
const { sleep } = require('../core/util');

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

async function applyReaction(deviceId, postUrl, reactionName, expectedAuthor, expectedText) {
  const reaction = normalizeReaction(reactionName);
  const { xml, target } = await openPost(deviceId, postUrl, expectedAuthor, expectedText);

  if (!target.button) {
    const block = ui.detectBlock(xml);
    if (block) return { status: 'skip', reaction, author: '', detail: block.text, block: block.kind };
    const who = expectedAuthor ? ` de ${expectedAuthor}` : '';
    return { status: 'fail', reaction, author: '', detail: `No encontré el botón de reacción${who}` };
  }

  const author = target.author || '';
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

