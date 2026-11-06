'use strict';

// Clasificacion de avisos de X: suspension y restriccion temporal.
const SUSPENDED_PHRASES = [
  'account suspended',
  'account is suspended', // banner real de X: "Your account is suspended"
  'cuenta suspendida',
  'this account has been suspended'
];
const RESTRICTED_PHRASES = [
  'temporarily restricted',
  'unable to perform this action'
];

function classifySuspension(text) {
  const t = String(text || '').toLowerCase();
  const s = SUSPENDED_PHRASES.find(p => t.includes(p));
  if (s) return { kind: 'suspended', phrase: s };
  const r = RESTRICTED_PHRASES.find(p => t.includes(p));
  if (r) return { kind: 'restricted', phrase: r };
  return null;
}

module.exports = { SUSPENDED_PHRASES, RESTRICTED_PHRASES, classifySuspension };

