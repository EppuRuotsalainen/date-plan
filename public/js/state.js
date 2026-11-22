// Shared app state + navigation. Views import from here (no circular imports with app.js).
import { makeT } from './shared/i18n.js';

export const app = {
  token: null,        // current link token (from the # fragment or localStorage)
  initData: null,     // Telegram Mini App initData (v1.5)
  tg: null,           // window.Telegram.WebApp when inside Telegram
  me: null,
  partner: null,
  tz: 'Europe/Helsinki',
  scope: '*',
  lang: 'fi',
  dicts: {},
  cleanup: [],
  route: null,        // set by app.js
};

// ---- localStorage (always guarded: may be unavailable in private mode / webviews) ----
const P = 'dates.';
export function lsGet(k, d = null) {
  try { const v = localStorage.getItem(P + k); return v == null ? d : JSON.parse(v); } catch { return d; }
}
export function lsSet(k, v) {
  try { localStorage.setItem(P + k, JSON.stringify(v)); } catch { /* ignore */ }
}

// ---- i18n ----
async function loadDict(lang) {
  if (!app.dicts[lang]) {
    const r = await fetch(`/i18n/${lang}.json`);
    app.dicts[lang] = await r.json();
  }
  return app.dicts[lang];
}
export async function tFor(lang) {
  await Promise.all([loadDict(lang), loadDict('fi')]);
  return makeT(app.dicts[lang], app.dicts.fi, lang);
}

/** UI language default: Telegram language_code (Mini App), else browser language, else Finnish. */
export function detectLang() {
  const cands = [app.tg?.initDataUnsafe?.user?.language_code, ...(navigator.languages || [navigator.language])]
    .filter(Boolean).map((s) => s.toLowerCase());
  for (const c of cands) {
    if (c.startsWith('fi')) return 'fi';
    if (c.startsWith('en')) return 'en';
  }
  return 'fi';
}

// ---- navigation (hash routing; the token stays in the fragment so links remain bookmarkable) ----
export const hashParams = () => new URLSearchParams(location.hash.slice(1));

export function href(params = {}) {
  const p = new URLSearchParams();
  let k = app.token;
  if (!params.p && app.scope !== '*' && lsGet('main')) k = lsGet('main'); // overview: prefer the main link
  if (k) p.set('k', k);
  for (const [key, v] of Object.entries(params)) if (v) p.set(key, v);
  return '#' + (p.toString() || 'home');
}
export function go(params, { replace = false } = {}) {
  const url = href(params);
  if (replace) { history.replaceState(null, '', url); app.route(); } else location.hash = url;
}
/** Update the URL without re-rendering (e.g. new draft got its id). */
export function setUrlSilently(params) { history.replaceState(null, '', href(params)); }

export function onCleanup(fn) { app.cleanup.push(fn); }
export function runCleanup() {
  const fns = app.cleanup; app.cleanup = [];
  for (const fn of fns) { try { fn(); } catch { /* ignore */ } }
}
