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

// ---- a page left open across releases ----
/** A versioned asset (/v/<hash>/…) that is gone: this page belongs to an older release. */
export const isOldReleaseAsset = (url, status) => status === 404 && /\/v\/[0-9a-f]{12}\//.test(String(url));
/**
 * Load the current release instead (once a minute at most, so a real 404 can't loop). Returns false
 * when it won't (just reloaded), and the caller goes on with its error.
 */
export function reloadForNewRelease() {
  try {
    const last = Number(sessionStorage.getItem(P + 'reloadedAt') || 0);
    if (Date.now() - last < 60000) return false;
    sessionStorage.setItem(P + 'reloadedAt', String(Date.now()));
  } catch { /* no storage: reload anyway */ }
  location.reload();
  return true;
}

// ---- i18n ----
async function loadDict(lang) {
  if (!app.dicts[lang]) {
    const url = new URL(`../i18n/${lang}.json`, import.meta.url); // relative: also from /v/<hash>/js/
    const r = await fetch(url);
    // the release this page came from is gone (two deploys while it was open): load the current one
    if (isOldReleaseAsset(url, r.status) && reloadForNewRelease()) return new Promise(() => {});
    app.dicts[lang] = await r.json();
  }
  return app.dicts[lang];
}
export async function tFor(lang) {
  await Promise.all([loadDict(lang), loadDict('fi')]);
  return makeT(app.dicts[lang], app.dicts.fi, lang);
}

/** UI language when the member hasn't picked one: the server's DEFAULT_LANG (Finnish).
 *  Telegram's language_code and the browser language are deliberately not used. */
export function detectLang() {
  return app.defaultLang || 'fi';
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
