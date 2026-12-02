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

// Detecta login cerrado, captcha/verificación humana o Cloudflare en Brave.
// Se clasifican como omitidas, no como fallo, para no pintar el equipo en rojo
// por algo que no es del bot.
const CAPTCHA_RE = /verify you are human|verifies? that you are human|verifica que eres (?:un )?(?:ser )?humano|verifica que eres una persona|confirma que eres humano|confirm you are human|not a robot|no eres un robot|arkose|funcaptcha|automated activity|actividad automatizada|unusual (?:activity|traffic)|actividad inusual|tr[aá]fico inusual|suspicious activity|actividad sospechosa|security challenge|desaf[ií]o de seguridad/i;

const CAPTCHA_JS = `(() => {
  const t = (document.body ? document.body.innerText : '').slice(0, 20000);
  const ifr = document.querySelector('iframe[src*="arkose"], iframe[src*="funcaptcha"], iframe[title*="challenge" i], iframe[data-testid*="captcha" i]');
  return JSON.stringify({ text: t, iframe: !!ifr });
})()`;

async function detectBraveCaptcha(cdp, sid) {
  try {
    const raw = await cdp.evaluate(sid, CAPTCHA_JS);
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    if (o && o.iframe) return true;
    return CAPTCHA_RE.test(String(o && o.text || ''));
  } catch (e) {
    return false;
  }
}

async function detectBraveBlock(cdp, sid) {
  try {
    const raw = await cdp.evaluate(sid, SUSPEND_JS);
    const o = typeof raw === 'string' ? JSON.parse(raw) : raw;
    const t = String(o && o.text || '').toLowerCase();
    if (/log in|sign in|iniciar sesi[oó]n|crear cuenta|join x|correo electr[oó]nico o nombre/.test(t)) {
      return { kind: 'session' };
    }
    if (CAPTCHA_RE.test(t)) {
      return { kind: 'captcha' };
    }
    if (/verificaci[oó]n de seguridad|verifique que es un ser humano|cloudflare|verifying you are human/.test(t)) {
      return { kind: 'cloudflare' };
    }
  } catch (e) { /* sin bloqueo detectable */ }
  return null;
}

module.exports = { SUSPEND_JS, detectSuspensionBrave, detectBraveBlock, detectBraveCaptcha };

