'use strict';

// Facebook: leer cuentas del selector de perfiles y cambiar de cuenta.
// Soporta la interfaz en inglés y en español.

const ui = require('./ui');
const { sleep } = require('../core/util');

const SKIP_LABELS = new Set([
  // inglés
  'dismiss', 'back', 'other accounts', 'create facebook page',
  'go to meta account settings', 'meta logo', 'log into another account',
  'meta ai', 'saved', 'memories', 'marketplace', 'dating', 'see more',
  'help and support', 'settings and privacy', 'upgrades', 'facebook plus',
  'close menu.', 'search', 'messaging', 'menu', 'facebook logo',
  // español
  'cancelar', 'atrás', 'otras cuentas', 'crear página de facebook',
  'ir a configuración de la cuenta de meta', 'logotipo de meta',
  'iniciar sesión en otra cuenta', 'meta ai', 'guardado', 'recuerdos',
  'marketplace', 'parejas', 'ver más', 'ayuda y soporte técnico',
  'configuración y privacidad', 'mejoras', 'cierra el menú.',
  'buscar', 'mensajería', 'menú', 'logotipo de facebook', 'tus accesos directos',
  'cerrar', 'close', 'añadir cuenta', 'agregar cuenta', 'panel profesional',
  'grupos', 'inicio', 'configuración', 'configuracion', 'guardado', 'recuerdos',
  'página', 'pagina', 'páginas', 'paginas', 'perfil', 'profile',
  'ir al centro de cuentas', 'centro de cuentas', 'account center',
  'configuración de la cuenta', 'cuenta', 'cuentas'
]);

function plain(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

const SKIP_NORM = new Set([...SKIP_LABELS].map(plain));

function stripNotifications(s) {
  return String(s || '')
    .replace(/,\s*\d+\+?\s+notifications?.*$/i, '')
    .replace(/^\d+\+?\s+notifications?.*$/i, '')
    .replace(/\s+\d+\+?\s+notifications?.*$/i, '')
    .replace(/,\s*\d+\+?\s+notificaciones?.*$/i, '')
    .replace(/^\d+\+?\s+notificaciones?.*$/i, '')
    .replace(/\s+\d+\+?\s+notificaciones?.*$/i, '')
    .replace(/,\s*(cambiar a tu perfil|consulta tu perfil|ver tu perfil|see your profile).*$/i, '')
    .trim();
}

function looksLikeName(s) {
  const t = stripNotifications(s);
  if (!t || t.length < 3 || t.length > 48) return false;
  if (SKIP_NORM.has(plain(t))) return false;
  if (/notification|notificaci|profile picture|foto del perfil|see all|ver todo|settings|configuraci|privacy|privacidad|shortcut|acceso|button|botón|header|encabezado/i.test(t)) return false;
  if (!/^[A-Za-zÁÉÍÓÚÜÑáéíóúüñ][A-Za-z0-9ÁÉÍÓÚÜÑáéíóúüñ.' -]*$/.test(t)) return false;
  return t.split(/\s+/).length >= 1;
}

function menuOpened(xml) {
  return !!ui.find(xml, n =>
    /close menu\.?|cierra el menú\.?/i.test(ui.label(n)) ||
    /abrir opción para cambiar de perfil|open profile switcher/i.test(ui.label(n)) ||
    /,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i.test(ui.desc(n)));
}

function menuButton(xml) {
  return ui.find(xml, n => /^(Menu|Menú)$/i.test(ui.desc(n)) && ui.clickable(n));
}

function bottomMenuButton(xml) {
  return ui.find(xml, n => /^(Menu|Menú),\s*(tab|pestaña)\s*\d+\s*(of|de)\s*\d+$/i.test(ui.desc(n)) && ui.clickable(n)) ||
    ui.find(xml, n => /^(Menu|Menú),\s*(tab|pestaña)/i.test(ui.label(n)) && ui.clickable(n));
}

async function tapMenuButton(deviceId, xml) {
  const btn = menuButton(xml) || bottomMenuButton(xml);
  if (!btn) return null;
  await ui.tapNode(deviceId, btn);
  await sleep(1200);
  return ui.dump(deviceId, 'menu-open');
}

async function openMenu(deviceId) {
  await ensureForeground(deviceId);

  // Camino rapido y acotado: como maximo 3 lecturas del arbol + 1 relanzado.
  // Antes, si el menu no aparecia, hacia 4 gestos, 2 relanzados y ~35 s.
  for (let attempt = 0; attempt < 3; attempt++) {
    await sleep(attempt === 0 ? 500 : 800);
    const xml = await ui.dump(deviceId, 'menu' + attempt);
    if (menuOpened(xml)) return xml;

    const dlg = ui.find(xml, n =>
      /^(Permitir|Allow|Mientras usas|While using|Cerrar aplicación|Close app|Esperar|Wait)$/i.test(ui.label(n)) &&
      ui.clickable(n));
    if (dlg) { await ui.dismissSystemDialog(deviceId, xml); continue; }

    // El boton "Menu/Menú" esta en la barra inferior o en la superior.
    const after = await tapMenuButton(deviceId, xml);
    if (after && menuOpened(after)) return after;

    if (attempt === 0) {
      // Barra superior oculta: revelarla con un gesto lateral.
      const size = await ui.screenSize(deviceId);
      await ui.swipe(deviceId, 5, size.h * 0.48, size.w * 0.72, size.h * 0.48, 320);
    }
  }

  // Ultimo recurso: relanzar la app una vez.
  await ui.resetToFeed(deviceId);
  await sleep(2600);
  const xml = await ui.dump(deviceId, 'menu-final');
  if (menuOpened(xml)) return xml;
  const after = await tapMenuButton(deviceId, xml);
  if (after && menuOpened(after)) return after;

  // Algunas versiones ocultan la barra completa. El boton del perfil si
  // esta: desde el se abre el selector de perfiles.
  const profile = ui.find(xml, n =>
    /^(Ir al perfil|Go to profile|Your profile|Tu perfil|Perfil|Profile)$/i.test(ui.label(n)) && ui.clickable(n));
  if (profile) {
    await ui.tapNode(deviceId, profile);
    await sleep(2200);
    const prof = await ui.dump(deviceId, 'profile-menu');
    if (menuOpened(prof) ||
        ui.find(prof, n => /cambiar de perfil|profile switcher|cambiar de cuenta|switch account/i.test(ui.desc(n)) && ui.clickable(n))) {
      return prof;
    }
  }

  throw new Error('No encontré el menú de Facebook');
}

async function closeMenu(deviceId) {
  const xml = await ui.dump(deviceId, 'menu-close');
  const close = ui.find(xml, n => /close menu\.?|cierra el menú\.?/i.test(ui.label(n)));
  if (close) { await ui.tapNode(deviceId, close); await sleep(700); return; }
  const fg = await ui.foreground(deviceId);
  if (fg.pkg === 'com.facebook.katana') { await ui.back(deviceId); await sleep(600); }
}

function isSwitcher(xml) {
  return !!ui.find(xml, n => /^(Cancelar|Cancel|Dismiss|Cerrar|Close)$/i.test(ui.label(n))) ||
    !!ui.find(xml, n => /crear página de facebook|create facebook page|ir a configuración de la cuenta de meta|go to meta account settings/i.test(ui.label(n))) ||
    !!ui.find(xml, n => /^other accounts|^otras cuentas/i.test(ui.label(n)));
}

// Espera a que el selector de cuentas aparezca (animacion de 1-2 s).
async function waitAccountsSheet(deviceId, ms) {
  const end = Date.now() + ms;
  let xml = null;
  for (let i = 0; i < 8; i++) {
    await sleep(600);
    xml = await ui.dump(deviceId, 'sheet' + i);
    if (isSwitcher(xml)) return xml;
    if (Date.now() > end) break;
  }
  return null;
}

async function openAccountsScreen(deviceId, menuXml) {
  let xml = menuXml || await openMenu(deviceId);
  const size = await ui.screenSize(deviceId);

  const openSheet = async () => {
    const switcher = ui.find(xml, n =>
      /open profile switcher|abrir selector de perfiles|cambiar de perfil|abrir opción para cambiar de perfil|opción para cambiar de perfil/i.test(ui.desc(n)) && ui.clickable(n));
    if (switcher) {
      await ui.tapNode(deviceId, switcher);
    } else {
      // El chevron esta a la derecha de la fila "Nombre, ver tu perfil".
      const row = ui.find(xml, n => /,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i.test(ui.desc(n)));
      const b = row ? ui.bounds(row) : null;
      if (b) await ui.tap(deviceId, b.x2 - 40, (b.y1 + b.y2) / 2);
      else await ui.tap(deviceId, size.w * 0.77, size.h * 0.085);
    }
    return await waitAccountsSheet(deviceId, 5000);
  };

  let sw = await openSheet();
  if (!sw) {
    // Reintento: subir el menu (pudo quedar desplazado) y volver a pulsar.
    await ui.swipe(deviceId, size.w * 0.45, size.h * 0.30, size.w * 0.45, size.h * 0.62, 300);
    await sleep(600);
    xml = await ui.dump(deviceId, 'menu-retry');
    sw = await openSheet();
  }
  if (!sw) return { xml: xml, opened: false };

  const other = ui.find(sw, n => /^other accounts|^otras cuentas/i.test(ui.label(n))) ||
    ui.find(sw, n => /^other accounts|^otras cuentas/i.test(ui.desc(n)) && ui.clickable(n));
  if (other) {
    await ui.tapNode(deviceId, other);
    sw = (await waitAccountsSheet(deviceId, 3000)) || sw;
  }
  return { xml: sw, opened: true };
}

function parseAccounts(xml, current) {
  const out = [];
  const add = name => {
    const t = stripNotifications(name);
    if (!looksLikeName(t)) return;
    if (!out.some(x => plain(x) === plain(t))) out.push(t);
  };
  if (current) add(current);
  for (const n of ui.findAll(xml, n => !!ui.label(n))) {
    const t = stripNotifications(ui.label(n));
    if (t) add(t);
  }
  return out;
}

async function closeAccounts(deviceId, current) {
  const xml = await ui.dump(deviceId, 'accounts-close');
  const cancel = ui.find(xml, n => /^(Cancelar|Cancel|Dismiss|Cerrar|Close)$/i.test(ui.label(n)));
  if (cancel) {
    await ui.tapNode(deviceId, cancel);
    await sleep(600);
    // El menu sigue abierto detras; no se cierra aqui (la siguiente accion
    // lo reutiliza o la app se reinicia). Antes costaba ~2.5 s extra.
    return;
  }
  if (current) {
    const node = ui.find(xml, n => plain(stripNotifications(ui.label(n))) === plain(current));
    if (node) {
      await ui.tapNode(deviceId, node);
      await sleep(1800);
      return;
    }
  }
  await ui.back(deviceId);
  await sleep(600);
  // No se pulsa BACK otra vez: si el selector ya se cerro, el segundo BACK
  // salia de Facebook y dejaba la app en el escritorio.
}

async function findVisibleAccount(deviceId, name) {
  const target = plain(name);
  const size = await ui.screenSize(deviceId);
  let xml = await ui.dump(deviceId, 'accounts-find');
  let sig = '';

  for (let attempt = 0; attempt < 10; attempt++) {
    const candidates = ui.findAll(xml, n => plain(stripNotifications(ui.label(n))) === target);
    for (const node of candidates) {
      const c = ui.center(node);
      if (c && c.y > size.h * 0.08 && c.y < size.h * 0.92) return { node, xml };
    }
    const now = contentSig(xml);
    if (attempt > 0 && now === sig) break; // la lista ya no se mueve
    sig = now;
    await ui.swipe(deviceId, size.w / 2, size.h * 0.78, size.w / 2, size.h * 0.38, 350);
    await sleep(700);
    xml = await ui.dump(deviceId, 'accounts-scroll');
  }
  return { node: null, xml };
}

function chooserScreen(xml) {
  return !!ui.find(xml, n =>
    /usar otro perfil|use another profile|crear cuenta nueva|create new account/i.test(ui.label(n)));
}

function feedVisible(xml) {
  return !!ui.find(xml, n =>
    /^(Menú|Menu)$/i.test(ui.desc(n)) ||
    /^(Inicio|Home),\s*(pestaña|tab)/i.test(ui.label(n)) ||
    /^(Inicio|Home)$/i.test(ui.desc(n)) ||
    /¿Qué estás pensando\?|What's on your mind\?/i.test(ui.label(n)) ||
    /^(Reels|Marketplace|Notificaciones|Notifications)$/i.test(ui.desc(n)));
}

async function recoverFromChooser(deviceId) {
  let xml = await ui.dump(deviceId, 'chooser-recover');
  if (!chooserScreen(xml)) return false;
  const names = parseAccounts(xml)
    .filter(n => !/facebook from meta|configuraci|settings|usar otro|use another|crear cuenta|create new|inicia sesi|log in/i.test(n))
    .slice(0, 5);
  for (const name of names) {
    const nodes = ui.findAll(xml, n => plain(stripNotifications(ui.label(n))) === plain(name));
    const node = nodes.find(n => ui.clickable(n)) || nodes[0];
    if (!node) continue;
    await ui.tapNode(deviceId, node);
    // El feed puede tardar y dumpsys sigue mostrando "loggedout":
    // se comprueba el contenido real de la pantalla.
    for (let i = 0; i < 6; i++) {
      await sleep(1500);
      const after = await ui.dump(deviceId, 'chooser-after');
      if (!chooserScreen(after) && feedVisible(after)) return true;
      if (i === 5) xml = after;
    }
  }
  return false;
}

async function listAccounts(deviceId) {
  let menuXml;
  try {
    menuXml = await openMenu(deviceId);
  } catch (e) {
    // Sesión cerrada: el equipo puede estar en el selector de perfiles
    // guardados. Elegir uno y reintentar el menú.
    if (!(await recoverFromChooser(deviceId))) throw e;
    await sleep(2500);
    menuXml = await openMenu(deviceId);
  }
  let current = '';
  const node = ui.find(menuXml, n => /,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i.test(ui.desc(n)));
  if (node) current = ui.desc(node).replace(/,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i, '').trim();

  const { xml, opened } = await openAccountsScreen(deviceId, menuXml);
  if (!opened) {
    await closeMenu(deviceId);
    return { current, accounts: current ? [current] : [], opened: false };
  }
  // El selector puede tener mas cuentas de las que caben en pantalla: se
  // recorre la lista hasta el final. Esto es lo que permite manejar 10-20
  // cuentas por telefono (200 en total) sin dejar ninguna fuera.
  const accounts = await listAllAccounts(deviceId, xml);
  if (!current && accounts.length) current = accounts[0];
  await closeAccounts(deviceId, current);
  return { current, accounts, opened };
}

// Firma del contenido visible: sirve para saber si el scroll movio la lista.
function contentSig(xml) {
  return ui.findAll(xml, n => !!ui.label(n)).map(n => ui.label(n)).join('|');
}

async function listAllAccounts(deviceId, xml0) {
  const names = [];
  const addAll = x => {
    for (const nm of parseAccounts(x)) {
      if (!names.some(v => plain(v) === plain(nm))) names.push(nm);
    }
  };
  const size = await ui.screenSize(deviceId);
  let xml = xml0 || await ui.dump(deviceId, 'accounts-all');
  addAll(xml);
  let sig = contentSig(xml);

  // Baja hasta que una pasada no mueva la pantalla (lista corta) o hasta 6.
  // Si la pantalla deja de ser el selector, se corta: nunca se leen nombres
  // del feed (eso inventaba cuentas que no existen).
  for (let i = 0; i < 6; i++) {
    await ui.swipe(deviceId, size.w / 2, size.h * 0.72, size.w / 2, size.h * 0.42, 420);
    await sleep(500);
    const next = await ui.dump(deviceId, 'accounts-list-' + i);
    if (!isSwitcher(next)) break;
    const nextSig = contentSig(next);
    addAll(next);
    if (nextSig === sig) break;
    sig = nextSig;
    xml = next;
  }
  return names;
}

// Lectura barata de la cuenta actual: abre el menu y lee el nombre, sin
// abrir el selector de perfiles. Importante con 10-20 cuentas por telefono:
// switchTo la usa en cada cambio y no puede recorrer la lista entera.
async function currentAccountFast(deviceId) {
  const label = /,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i;
  try {
    const xml = await openMenu(deviceId);
    const node = ui.find(xml, n => label.test(ui.desc(n)));
    const cur = node ? ui.desc(node).replace(label, '').trim() : '';
    // El menu acaba de abrirse: BACK lo cierra sin gastar otro dump.
    await ui.back(deviceId);
    await sleep(400);
    return cur;
  } catch (e) {
    return '';
  }
}

async function currentAccount(deviceId, fast) {
  if (fast) {
    const c = await currentAccountFast(deviceId);
    if (c) return c;
  }
  const r = await listAccounts(deviceId);
  return r.current;
}

async function switchTo(deviceId, name) {
  const target = plain(name);
  const t0 = Date.now();
  const stages = {};
  // Un solo openMenu: el mismo XML sirve para leer la cuenta actual y para
  // abrir el selector. Antes se abria el menu dos veces por cuenta.
  let t = Date.now();
  const menuXml = await openMenu(deviceId);
  stages.menu = Date.now() - t;
  const labelRe = /,\s*(see your profile|ver tu perfil|consulta tu perfil)$/i;
  const node = ui.find(menuXml, n => labelRe.test(ui.desc(n)));
  const current = node ? ui.desc(node).replace(labelRe, '').trim() : '';
  if (plain(current) === target) {
    await ui.back(deviceId);
    await sleep(400);
    return { ok: true, current, ms: Date.now() - t0, stages };
  }

  t = Date.now();
  const sc = await openAccountsScreen(deviceId, menuXml);
  stages.sheet = Date.now() - t;
  // Nombres visibles en el selector (incluye paginas): el flujo los usa para
  // seguir descubriendo paginas de cada perfil.
  const sheetNames = sc.opened ? parseAccounts(sc.xml || '') : [];
  if (!sc.opened) {
    await closeMenu(deviceId);
    return { ok: false, current, error: 'sin selector de cuentas', names: sheetNames, ms: Date.now() - t0, stages };
  }

  t = Date.now();
  const found = await findVisibleAccount(deviceId, name);
  stages.find = Date.now() - t;
  if (!found.node) {
    await closeAccounts(deviceId, current);
    return { ok: false, current, error: 'cuenta no encontrada', names: sheetNames, ms: Date.now() - t0, stages };
  }

  await ui.tapNode(deviceId, found.node);
  await sleep(2500);
  // Puede aparecer el dialogo de Google "Guardar informacion de inicio de
  // sesion?" y tapar la cuenta recien cambiada.
  await ui.dismissSystemDialog(deviceId);
  await sleep(600);

  const fg = await ui.foreground(deviceId);
  let after = await ui.dump(deviceId, 'after-switch');
  if (/guardar tu informaci[oó]n|save your login|ahora no|not now/i.test(after)) {
    await ui.dismissSystemDialog(deviceId, after);
    await sleep(900);
    after = await ui.dump(deviceId, 'after-switch2');
  }
  // .LogoutActivity = la cuenta pide contrasena: se omite y se vuelve a la
  // cuenta inicial. Nunca se intenta escribir contrasenas.
  const loggedOut = /logout|loggedout|login/i.test(fg.activity) ||
    !!ui.find(after, n => /^(Use another profile|Create new account|Usar otro perfil|Crear cuenta nueva)$/i.test(ui.label(n)));
  if (loggedOut) {
    return { ok: false, current: '', error: 'sesión caducada, se omite', block: 'session', loggedOut: true, names: sheetNames, ms: Date.now() - t0, stages };
  }

  // Verificacion: la app tarda en refrescar la identidad. Dos lecturas
  // (una inmediata y una tras volver al feed), no tres con reseteos.
  t = Date.now();
  let now = '';
  try {
    now = await currentAccount(deviceId, true);
  } catch (e) { now = ''; }
  if (plain(now) !== target) {
    try {
      await ui.resetToFeed(deviceId);
      await sleep(1200);
      now = await currentAccount(deviceId, true);
    } catch (e) { now = ''; }
  }
  stages.verify = Date.now() - t;
  const ok = plain(now) === target;
  return { ok, current: now, error: ok ? '' : 'no se pudo verificar el cambio', names: sheetNames, ms: Date.now() - t0, stages };
}

async function pickFromChooser(deviceId, name) {
  const target = plain(name);
  // Si la app esta pidiendo contraseña, BACK devuelve al selector de cuentas.
  try {
    const fg0 = await ui.foreground(deviceId);
    if (/logout|loggedout|login/i.test(fg0.activity)) {
      await ui.back(deviceId);
      await sleep(1500);
    }
  } catch (e) { /* seguimos */ }
  const xml = await ui.dump(deviceId, 'chooser');
  const nodes = ui.findAll(xml, n => plain(stripNotifications(ui.label(n))) === target);
  const node = nodes.find(n => ui.clickable(n)) || nodes[0];
  if (!node) return false;
  await ui.tapNode(deviceId, node);
  await sleep(5000);
  const fg = await ui.foreground(deviceId);
  if (fg.pkg !== 'com.facebook.katana' || /loggedout/i.test(fg.activity)) return false;
  try {
    const cur = await currentAccount(deviceId, true);
    return plain(cur) === target;
  } catch (e) {
    return !/loggedout/i.test(fg.activity);
  }
}

// Respaldo: desde la pantalla de contraseña, volver al selector y probar
// otras cuentas hasta que una abra la app sin pedir contraseña.
// Respaldo: relanzar la app, entrar al selector de perfiles y probar
// cuentas hasta que una abra el feed sin pedir contraseña.
// Respaldo: cerrar la app, reabrirla en el selector y entrar con OTRA
// cuenta (la que pedia contraseña queda descartada).
async function recoverAny(deviceId, skipName) {
  const { adbText } = require('../core/adb');
  const skip = plain(skipName || '');
  const launch = async () => {
    try {
      await adbText(['-s', deviceId, 'shell', 'am', 'force-stop', 'com.facebook.katana']);
    } catch (e) {}
    await sleep(1500);
    try {
      await adbText(['-s', deviceId, 'shell', 'am', 'start', '-n', 'com.facebook.katana/.LoginActivity']);
    } catch (e) {}
    await sleep(9000);
    try { await ui.dismissSystemDialog(deviceId); } catch (e) {}
  };
  try {
    await launch();
    const fg0 = await ui.foreground(deviceId);
    if (/FbMainTabActivity|ImmersiveActivity/i.test(fg0.activity)) {
      try { return await currentAccount(deviceId); } catch (e) { return ''; }
    }
    for (let round = 0; round < 2; round++) {
      const xml = await ui.dump(deviceId, 'chooser-any' + round);
      const names = parseAccounts(xml).filter(n => plain(n) !== skip);
      for (const name of names.slice(0, 8)) {
        const node = ui.find(xml, n =>
          ui.clickable(n) && plain(stripNotifications(ui.label(n))) === plain(name));
        if (!node) continue;
        await ui.tapNode(deviceId, node);
        await sleep(5200);
        try { await ui.dismissSystemDialog(deviceId); } catch (e) {}
        const fg2 = await ui.foreground(deviceId);
        if (/FbMainTabActivity|ImmersiveActivity/i.test(fg2.activity)) return name;
        if (/DeviceBasedLogin|logout|loggedout|login/i.test(fg2.activity)) {
          await launch();
          break;
        }
      }
    }
  } catch (e) { /* sin recuperacion */ }
  return '';
}

async function ensureForeground(deviceId) {
  const fg = await ui.foreground(deviceId);
  if (fg.pkg !== 'com.facebook.katana') await ui.bringFront(deviceId);
}

module.exports = {
  openMenu, openAccountsScreen, listAllAccounts, closeMenu, closeAccounts,
  findVisibleAccount, waitAccountsSheet, currentAccountFast, listAccounts,
  recoverAny,
  plain,
  stripNotifications,
  menuOpened,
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





