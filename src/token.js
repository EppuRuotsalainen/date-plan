// HMAC-signed member link tokens. Pure WebCrypto: used by the Worker and by scripts/*.mjs (Node).
//
// Format:  v1.<base64url("memberId:ver:scope")>.<base64url(HMAC-SHA256(secret, "tok.v1."+payload)[0..16])>
//   memberId  random id of a member
//   ver       members.token_ver at signing time (bump to revoke)
//   scope     "*" (main link) or a plan id (link valid for that plan only)

const enc = new TextEncoder();
const dec = new TextDecoder();

export function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
export function b64urlDecode(str) {
  const s = str.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(s + '='.repeat((4 - (s.length % 4)) % 4));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

const keys = new Map();
function hmacKey(secret) {
  let k = keys.get(secret);
  if (!k) {
    k = crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    keys.set(secret, k);
  }
  return k;
}
export async function hmac(secretOrKeyBytes, data) {
  const key = typeof secretOrKeyBytes === 'string'
    ? await hmacKey(secretOrKeyBytes)
    : await crypto.subtle.importKey('raw', secretOrKeyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, typeof data === 'string' ? enc.encode(data) : data));
}
export function safeEqual(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}
export async function sha256Hex(s) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(s)));
  return [...h].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function checkSecret(secret) {
  if (typeof secret !== 'string' || secret.length < 32) throw new Error('TOKEN_SECRET missing or shorter than 32 chars');
}

const ID_RE = /^[A-Za-z0-9]{8,24}$/;
const TOKEN_RE = /^v1\.([A-Za-z0-9_-]{8,120})\.([A-Za-z0-9_-]{22})$/;
const PAYLOAD_RE = /^([A-Za-z0-9]{8,24}):(\d{1,6}):(\*|[A-Za-z0-9]{8,24})$/;

export async function signToken(secret, { memberId, ver, scope = '*' }) {
  checkSecret(secret);
  if (!ID_RE.test(memberId) || !(scope === '*' || ID_RE.test(scope))) throw new Error('bad token claim');
  const p = b64url(enc.encode(`${memberId}:${ver | 0}:${scope}`));
  const mac = (await hmac(secret, 'tok.v1.' + p)).slice(0, 16);
  return `v1.${p}.${b64url(mac)}`;
}

/** Returns { memberId, ver, scope } or null. Never touches storage. */
export async function verifyToken(secret, token) {
  checkSecret(secret);
  if (typeof token !== 'string' || token.length > 200) return null;
  const m = TOKEN_RE.exec(token);
  if (!m) return null;
  let given;
  try { given = b64urlDecode(m[2]); } catch { return null; }
  const expected = (await hmac(secret, 'tok.v1.' + m[1])).slice(0, 16);
  if (!safeEqual(given, expected)) return null;
  let payload;
  try { payload = dec.decode(b64urlDecode(m[1])); } catch { return null; }
  const p = PAYLOAD_RE.exec(payload);
  if (!p) return null;
  return { memberId: p[1], ver: +p[2], scope: p[3] };
}

const ALPHA = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** Unbiased random base62 id. */
export function randomId(len = 12) {
  let s = '';
  while (s.length < len) {
    for (const b of crypto.getRandomValues(new Uint8Array(len * 2))) {
      const v = b & 63;
      if (v < 62) s += ALPHA[v];
      if (s.length === len) break;
    }
  }
  return s;
}

// ---------------------------------------------------------------------------------------------
// Public card links: read-only, no member identity.
// Format:  c1.<base64url("planId:shareVer")>.<base64url(HMAC-SHA256(secret, "card.v1."+payload)[0..16])>
// A different prefix and MAC domain ("card.v1.") than member tokens ("tok.v1."), so neither kind
// can ever be accepted as the other. Revoke by bumping the plan's shareVer.
const CARD_RE = /^c1\.([A-Za-z0-9_-]{8,60})\.([A-Za-z0-9_-]{22})$/;
const CARD_PAYLOAD_RE = /^([A-Za-z0-9]{12}):(\d{1,6})$/;

export async function signCardToken(secret, { planId, ver }) {
  checkSecret(secret);
  if (!/^[A-Za-z0-9]{12}$/.test(planId) || !(ver >= 1)) throw new Error('bad card claim');
  const p = b64url(enc.encode(`${planId}:${ver | 0}`));
  const mac = (await hmac(secret, 'card.v1.' + p)).slice(0, 16);
  return `c1.${p}.${b64url(mac)}`;
}

/** Returns { planId, ver } or null. Never touches storage. */
export async function verifyCardToken(secret, token) {
  checkSecret(secret);
  if (typeof token !== 'string' || token.length > 120) return null;
  const m = CARD_RE.exec(token);
  if (!m) return null;
  let given;
  try { given = b64urlDecode(m[2]); } catch { return null; }
  const expected = (await hmac(secret, 'card.v1.' + m[1])).slice(0, 16);
  if (!safeEqual(given, expected)) return null;
  let payload;
  try { payload = dec.decode(b64urlDecode(m[1])); } catch { return null; }
  const p = CARD_PAYLOAD_RE.exec(payload);
  return p ? { planId: p[1], ver: +p[2] } : null;
}

// ---------------------------------------------------------------------------------------------
// Calendar file links: GET /ics/<token>.ics. Read-only, no member identity, one plan's .ics only.
// Format:  i1.<base64url("planId:ver:kind")>.<base64url(HMAC-SHA256(secret, "ics.v1."+payload)[0..16])>
//   kind  c = the creator's copy, a = the answerer's copy (notes, "Seurana <the other one>"),
//         p = public card copy (no notes, no names)
//   ver   c/a: that member's token_ver (revoked by "Uusi linkki" for the member);
//         p: the plan's shareVer (revoked with the public card link)
const ICS_RE = /^i1\.([A-Za-z0-9_-]{8,60})\.([A-Za-z0-9_-]{22})$/;
const ICS_PAYLOAD_RE = /^([A-Za-z0-9]{12}):(\d{1,6}):([cap])$/;

export async function signIcsToken(secret, { planId, ver, kind }) {
  checkSecret(secret);
  if (!/^[A-Za-z0-9]{12}$/.test(planId) || !(ver >= 1) || !/^[cap]$/.test(kind)) throw new Error('bad ics claim');
  const p = b64url(enc.encode(`${planId}:${ver | 0}:${kind}`));
  const mac = (await hmac(secret, 'ics.v1.' + p)).slice(0, 16);
  return `i1.${p}.${b64url(mac)}`;
}

/** Returns { planId, ver, kind } or null. Never touches storage. */
export async function verifyIcsToken(secret, token) {
  checkSecret(secret);
  if (typeof token !== 'string' || token.length > 120) return null;
  const m = ICS_RE.exec(token);
  if (!m) return null;
  let given;
  try { given = b64urlDecode(m[2]); } catch { return null; }
  const expected = (await hmac(secret, 'ics.v1.' + m[1])).slice(0, 16);
  if (!safeEqual(given, expected)) return null;
  let payload;
  try { payload = dec.decode(b64urlDecode(m[1])); } catch { return null; }
  const p = ICS_PAYLOAD_RE.exec(payload);
  return p ? { planId: p[1], ver: +p[2], kind: p[3] } : null;
}
