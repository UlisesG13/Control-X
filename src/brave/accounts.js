'use strict';

// Deteccion de suspension y bloqueos (login/Cloudflare) en Brave.

const { classifySuspension } = require('../core/suspension');
const SUSPEND_JS = `(() => JSON.stringify({
  text: (document.body ? document.body.innerText : '').slice(0, 20000)
}))()`;

async function detectSuspensionBrave(cdp, sid) {
  try {
    const raw = await cdp.evaluate(sid, SUSPEND_JS);
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    return classifySuspension(o && o.text);
  } catch (e) {
    return null; // si no se puede leer, no se inventa una suspensión
  }
}

// Detecta login cerrado o Cloudflare en Brave. Se clasifican como omitidas,
// no como fallo, para no pintar el equipo en rojo por algo que no es del bot.
async function detectBraveBlock(cdp, sid) {
  try {
    const raw = await cdp.evaluate(sid, SUSPEND_JS);
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const t = String(o && o.text || '').toLowerCase();
    if (/log in|sign in|iniciar sesi[oó]n|crear cuenta|join x|correo electr[oó]nico o nombre/.test(t)) {
      return { kind: 'session' };
    }
    if (/verificaci[oó]n de seguridad|verifique que es un ser humano|cloudflare|verifying you are human/.test(t)) {
      return { kind: 'cloudflare' };
    }
  } catch (e) { /* sin bloqueo detectable */ }
  return null;
}

module.exports = { SUSPEND_JS, detectSuspensionBrave, detectBraveBlock };

