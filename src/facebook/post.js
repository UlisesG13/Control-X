'use strict';

// Facebook: abrir la publicación, leer el estado y aplicar una reacción.

const ui = require('./ui');
const { sleep } = require('../core/util');

const REACTIONS = ['Like', 'Love', 'Care', 'Haha', 'Wow', 'Sad', 'Angry'];
const REACTION_RE = /^(Like|Love|Care|Haha|Wow|Sad|Angry) button(,|\.)/i;

function normalizeReaction(value) {
  const v = String(value || 'like').toLowerCase();
  const found = REACTIONS.find(r => r.toLowerCase() === v);
  return found || 'Like';
}

function isReactionButton(node) {
  return ui.clickable(node) && REACTION_RE.test(ui.desc(node));
}

function reactionState(node) {
  const d = ui.desc(node);
  const m = REACTION_RE.exec(d);
  if (!m) return null;
  if (/button,\s*pressed/i.test(d)) return m[1];
  return null;
}

function plainAuthor(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function plainText(s) {
  return String(s || '')
    .replace(/&#10;|&#13;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
}

function targetInfo(xml, expectedAuthor, expectedText) {
  const wantAuthor = plainAuthor(expectedAuthor);
  const wantText = plainText(expectedText);
  const list = ui.nodes(xml);

  // 1) Por texto de la publicación: es lo más fiable para no reaccionar a otro post.
  if (wantText) {
    const needle = wantText.slice(0, 40);
    const idx = list.findIndex(n => plainText(ui.label(n)).includes(needle));
    if (idx >= 0) {
      let author = '';
      for (let i = 0; i <= idx; i++) {
        const m = /^More options for (.+?)[’']s post$/i.exec(ui.label(list[i]));
        if (m) author = m[1];
      }
      for (let i = idx; i < list.length && i < idx + 40; i++) {
        if (isReactionButton(list[i])) return { button: list[i], author };
      }
    }
    // Si el texto esperado no aparece, no adivinamos: mejor fallar que reaccionar a otro.
    return { button: null, author: '', first: null, firstAuthor: '' };
  }

  // 2) Sin texto: por autor o, si no hay autor, el primer botón.
  let author = '';
  let firstButton = null;
  let firstAuthor = '';
  for (const n of list) {
    const m = /^More options for (.+?)[’']s post$/i.exec(ui.label(n));
    if (m) author = m[1];
    if (!isReactionButton(n)) continue;
    if (!firstButton) { firstButton = n; firstAuthor = author; }
    if (!wantAuthor || plainAuthor(author) === wantAuthor) {
      return { button: n, author, first: firstButton, firstAuthor };
    }
  }
  return {
    button: wantAuthor ? null : firstButton,
    author: wantAuthor ? '' : firstAuthor,
    first: firstButton,
    firstAuthor
  };
}

function dockReactions(xml) {
  const out = new Map();
  for (const n of ui.nodes(xml)) {
    const d = ui.desc(n);
    if (REACTIONS.includes(d) && ui.clickable(n)) out.set(d, n);
  }
  return out;
}

async function openPost(deviceId, url, expectedAuthor, expectedText) {
  await ui.launchUrl(deviceId, url);
  await sleep(9000);
  await ui.closeImmersive(deviceId);

  let xml = await ui.dump(deviceId, 'post');
  let target = targetInfo(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  // Segundo intento en frío: la app a veces ignora el enlace con la tarea viva.
  await ui.forceStop(deviceId);
  await sleep(800);
  await ui.launchUrl(deviceId, url);
  await sleep(10000);
  await ui.closeImmersive(deviceId);
  xml = await ui.dump(deviceId, 'post2');
  target = targetInfo(xml, expectedAuthor, expectedText);
  if (target.button) return { xml, target };

  // Tercer intento: bajar el feed buscando el texto de la publicación.
  const size = await ui.screenSize(deviceId);
  for (let i = 0; i < 6 && !target.button; i++) {
    await ui.swipe(deviceId, size.w / 2, size.h * 0.78, size.w / 2, size.h * 0.38, 350);
    await sleep(900);
    xml = await ui.dump(deviceId, 'post-scroll');
    target = targetInfo(xml, expectedAuthor, expectedText);
  }
  return { xml, target };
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
    const now = targetInfo(after, author, expectedText);
    if (now.button && reactionState(now.button) === reaction) {
      return { status: 'ok', reaction, author, detail: `${reaction} aplicada` };
    }
    lastError = 'No se pudo verificar la reacción';
    target.button = now.button || target.button;
    await sleep(700);
  }

  return { status: 'fail', reaction, author, detail: lastError || 'No se pudo aplicar la reacción' };
}

module.exports = {
  REACTIONS,
  normalizeReaction,
  isReactionButton,
  reactionState,
  targetInfo,
  openPost,
  applyReaction
};
