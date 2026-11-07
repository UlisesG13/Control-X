'use strict';

// Facebook: leer cuentas del selector de perfiles y cambiar de cuenta.

const {
  dump, find, findAll, label, desc, clickable, center, tapNode, back,
  bringFront, resetToFeed, foreground, swipe, screenSize, sleep
} = (() => {
  const ui = require('./ui');
  return { ...ui, sleep: require('../core/util').sleep };
})();

const SKIP_LABELS = new Set([
  'dismiss', 'back', 'other accounts', 'create facebook page',
  'go to meta account settings', 'meta logo', 'log into another account',
  'meta ai', 'saved', 'memories', 'marketplace', 'dating', 'see more',
  'help and support', 'settings and privacy', 'upgrades', 'facebook plus',
  'close menu.', 'search', 'messaging', 'menu', 'facebook logo'
]);

function plain(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function stripNotifications(s) {
  return String(s || '')
    .replace(/,\s*\d+\s+notifications?.*$/i, '')
    .replace(/^\d+\s+notifications?.*$/i, '')
    .replace(/\s+\d+\s+notifications?.*$/i, '')
    .trim();
}

function looksLikeName(s) {
  const t = stripNotifications(s);
  if (!t || t.length < 3 || t.length > 48) return false;
  if (SKIP_LABELS.has(plain(t))) return false;
  if (/notification|profile picture|see all|settings|privacy|shortcut|button|header/i.test(t)) return false;
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-zÁÉÍÓÚÜÑáéíóúüñ.' -]*$/.test(t)) return false;
  return t.split(/\s+/).length >= 2;
}

async function openMenu(deviceId) {
  let xml = await dump(deviceId, 'menu');
  const opened = x => find(x, n => /,\s*see your profile$/i.test(desc(n)) || label(n) === 'Close menu.');
  if (opened(xml)) return xml;

  const size = await screenSize(deviceId);
  const drawer = async tag => {
    await swipe(deviceId, 5, size.h * 0.48, size.w * 0.72, size.h * 0.48, 320);
    await sleep(1200);
    return dump(deviceId, tag);
  };

  // Versiones antiguas: botón hamburguesa.
  let btn = find(xml, n => desc(n) === 'Menu' && clickable(n));
  if (btn) {
    await tapNode(deviceId, btn);
    await sleep(1200);
    xml = await dump(deviceId, 'menu-open');
    if (opened(xml)) return xml;
  }

  // Versión actual: el menú se abre deslizando desde el borde izquierdo.
  for (let i = 0; i < 2; i++) {
    xml = await drawer('menu-drawer');
    if (opened(xml)) return xml;
  }

  await resetToFeed(deviceId);
  await sleep(1400);
  xml = await drawer('menu2');
  if (opened(xml)) return xml;

  throw new Error('No encontré el menú de Facebook');
}

async function closeMenu(deviceId) {
  const xml = await dump(deviceId, 'menu-close');
  const close = find(xml, n => desc(n) === 'Close menu.' || label(n) === 'Close menu.');
  if (close) { await tapNode(deviceId, close); await sleep(700); return; }
  const fg = await foreground(deviceId);
  if (fg.pkg === 'com.facebook.katana') {
    await back(deviceId);
    await sleep(600);
  }
}

async function currentAccount(deviceId) {
  const xml = await openMenu(deviceId);
  const node = find(xml, n => /,\s*see your profile$/i.test(desc(n)));
  const name = node ? desc(node).replace(/,\s*see your profile$/i, '').trim() : '';
  await closeMenu(deviceId);
  return name;
}

async function openAccountsScreen(deviceId) {
  let xml = await openMenu(deviceId);

  let switcher = find(xml, n => desc(n) === 'Open profile switcher' && clickable(n))
    || find(xml, n => desc(n) === 'Open profile switcher');
  if (!switcher) throw new Error('No encontré el selector de perfiles');
  await tapNode(deviceId, switcher);
  await sleep(1200);
  xml = await dump(deviceId, 'switcher');

  let other = find(xml, n => /^Other accounts/i.test(desc(n)) && clickable(n))
    || find(xml, n => label(n) === 'Other accounts');
  if (!other) return { xml, opened: false };
  await tapNode(deviceId, other);
  await sleep(1200);
  xml = await dump(deviceId, 'accounts');
  return { xml, opened: true };
}

function parseAccounts(xml, current) {
  const out = [];
  const add = name => {
    const t = stripNotifications(name);
    if (!looksLikeName(t)) return;
    if (!out.some(x => plain(x) === plain(t))) out.push(t);
  };

  if (current) add(current);
  for (const n of findAll(xml, n => !!label(n))) {
    const t = stripNotifications(label(n));
    if (!t) continue;
    add(t);
  }
  return out;
}

async function closeAccounts(deviceId, current) {
  if (current) {
    const xml = await dump(deviceId, 'accounts-close');
    const node = find(xml, n => plain(stripNotifications(label(n))) === plain(current));
    if (node) {
      await tapNode(deviceId, node);
      await sleep(1800);
      return;
    }
  }
  await back(deviceId);
  await sleep(500);
  await back(deviceId);
  await sleep(500);
  await back(deviceId);
  await sleep(700);
}

async function listAccounts(deviceId) {
  const current = await currentAccount(deviceId);
  const { xml, opened } = await openAccountsScreen(deviceId);
  if (!opened) {
    await closeMenu(deviceId);
    return { current, accounts: current ? [current] : [], opened: false };
  }
  const accounts = parseAccounts(xml, current);
  await closeAccounts(deviceId, current);
  if (!accounts.length && current) accounts.push(current);
  return { current, accounts, opened: true };
}

async function findVisibleAccount(deviceId, name) {
  const target = plain(name);
  const size = await screenSize(deviceId);
  let xml = await dump(deviceId, 'accounts-find');

  for (let attempt = 0; attempt < 6; attempt++) {
    const candidates = findAll(xml, n => plain(stripNotifications(label(n))) === target);
    for (const node of candidates) {
      const c = center(node);
      if (c && c.y > size.h * 0.08 && c.y < size.h * 0.92) return { node, xml };
    }
    // La lista de cuentas puede seguir por debajo: subir contenido.
    await swipe(deviceId, size.w / 2, size.h * 0.78, size.w / 2, size.h * 0.38, 350);
    await sleep(700);
    xml = await dump(deviceId, 'accounts-scroll');
  }
  return { node: null, xml };
}

async function pickFromChooser(deviceId, name) {
  const target = plain(name);
  const xml = await dump(deviceId, 'chooser');
  const nodes = findAll(xml, n => plain(stripNotifications(label(n))) === target);
  const node = nodes.find(n => clickable(n)) || nodes[0];
  if (!node) return false;
  await tapNode(deviceId, node);
  await sleep(5000);
  const fg = await foreground(deviceId);
  if (fg.pkg !== 'com.facebook.katana' || /loggedout/i.test(fg.activity)) return false;
  try {
    const cur = await currentAccount(deviceId);
    return plain(cur) === target;
  } catch (e) {
    // Si el feed ya cargó, la sesión se recuperó aunque el menú tarde.
    return !/loggedout/i.test(fg.activity);
  }
}

async function switchTo(deviceId, name) {
  const target = plain(name);
  const current = await currentAccount(deviceId);
  if (plain(current) === target) return { ok: true, current };

  const { opened } = await openAccountsScreen(deviceId);
  if (!opened) {
    await closeMenu(deviceId);
    return { ok: false, current, error: 'sin selector de cuentas' };
  }

  const found = await findVisibleAccount(deviceId, name);
  if (!found.node) {
    await closeAccounts(deviceId, current);
    return { ok: false, current, error: 'cuenta no encontrada' };
  }

  await tapNode(deviceId, found.node);
  await sleep(3500);

  const fg = await foreground(deviceId);
  const after = await dump(deviceId, 'after-switch');
  const loggedOut = /loggedout/i.test(fg.activity) ||
    !!find(after, n => label(n) === 'Use another profile' || label(n) === 'Create new account');
  if (loggedOut) {
    return { ok: false, current: '', error: 'sesión caducada, se omite', block: 'session', loggedOut: true };
  }

  let now = '';
  try { now = await currentAccount(deviceId); } catch (e) { now = ''; }
  if (!now) {
    try {
      await resetToFeed(deviceId);
      now = await currentAccount(deviceId);
    } catch (e) { /* sin verificación */ }
  }
  const ok = plain(now) === target;
  return { ok, current: now, error: ok ? '' : 'no se pudo verificar el cambio' };
}

async function ensureForeground(deviceId) {
  const fg = await foreground(deviceId);
  if (fg.pkg !== 'com.facebook.katana') {
    await bringFront(deviceId);
  }
}

module.exports = {
  plain,
  stripNotifications,
  openMenu,
  closeMenu,
  currentAccount,
  openAccountsScreen,
  parseAccounts,
  listAccounts,
  switchTo,
  pickFromChooser,
  ensureForeground
};
