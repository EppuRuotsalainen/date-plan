// Telegram Mini App boot. Loaded only for /?tg=1 URLs (bot "Open" buttons).
// Identity = Telegram initData, verified by the Worker (HMAC with the bot token). No link token.
//
// The app doesn't wait for Telegram's script: Telegram also passes the launch data in the URL
// (#tgWebAppData=…&tgWebAppPlatform=…&tgWebAppThemeParams=…), so it starts with that right away,
// and telegram-web-app.js (back button, header colours, viewport events, opening links) loads
// alongside, with a time limit. If it never arrives, the in-page back arrows come back.
import { app } from './state.js';

const SCRIPT = 'https://telegram.org/js/telegram-web-app.js';
const SCRIPT_TIMEOUT_MS = 4000;
const STORED = '__telegram__initParams'; // where telegram-web-app.js keeps the launch data (it reads it back from there)

/** Load a script; resolves true when it loaded, false on an error or after timeoutMs. onLoad runs whenever it does load. */
function loadScript(src, timeoutMs, onLoad) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = () => { onLoad?.(); resolve(true); };
    s.onerror = () => resolve(false);
    setTimeout(() => resolve(false), timeoutMs);
    document.head.append(s);
  });
}

/** Telegram's launch data: from the URL, or after a reload inside Telegram from what its script stored. */
function launchParams() {
  const hash = new URLSearchParams(location.hash.slice(1));
  if (hash.get('tgWebAppData')) return Object.fromEntries(hash);
  try { return JSON.parse(sessionStorage.getItem(STORED) || 'null') || {}; } catch { return {}; }
}

/** Light or dark from Telegram's theme background (the same rule telegram-web-app.js uses). */
function schemeOf(params) {
  try {
    const m = /^#?([0-9a-f]{6})$/i.exec(JSON.parse(params.tgWebAppThemeParams || '{}').bg_color || '');
    if (!m) return null;
    const n = parseInt(m[1], 16), r = n >> 16, g = (n >> 8) & 255, b = n & 255;
    return Math.sqrt(0.299 * r * r + 0.587 * g * g + 0.114 * b * b) < 120 ? 'dark' : 'light';
  } catch { return null; }
}

export async function initTelegram(qs) {
  const root = document.documentElement;
  const params = launchParams();
  if (params.tgWebAppData) {
    // Start now with the URL's launch data. Keep a copy where Telegram's script looks for it, so
    // the URL can be cleaned before the script arrives.
    try { sessionStorage.setItem(STORED, JSON.stringify(params)); } catch { /* private mode */ }
    start(qs, params.tgWebAppData, params.tgWebAppPlatform || null, schemeOf(params));
    loadScript(SCRIPT, SCRIPT_TIMEOUT_MS, () => setup(window.Telegram?.WebApp))
      .then((ok) => { if (!ok && !app.tg) delete root.dataset.tg; }); // no Telegram back button: the in-page arrows again
    return;
  }
  // No launch data in the URL (e.g. ?tg=1 opened in a normal browser): only the script can tell.
  await loadScript(SCRIPT, SCRIPT_TIMEOUT_MS);
  const W = window.Telegram?.WebApp;
  if (!W?.initData) return; // a normal browser: link tokens
  start(qs, W.initData, W.platform || null, W.colorScheme === 'dark' ? 'dark' : 'light');
  setup(W);
}

function start(qs, initData, platform, scheme) {
  app.inTelegram = true; // for rendering (app.tg is the script's API, once it has loaded)
  app.tgPlatform = platform;
  app.initData = initData;
  app.startPlan = qs.get('p') || new URLSearchParams(initData).get('start_param') || null;
  app.startSection = qs.get('s') || null; // 'suggest' / 'settings': the bot's buttons and /asetukset
  const root = document.documentElement;
  root.dataset.tg = '';
  if (scheme) root.dataset.theme = scheme;
  // Drop Telegram's #tgWebAppData… fragment; our router uses the fragment.
  history.replaceState(null, '', location.pathname + location.search);
}

/** Once telegram-web-app.js is there: header colours, back button, viewport events. */
function setup(W) {
  if (!W || app.tg) return;
  app.tg = W;
  const root = document.documentElement;
  root.dataset.tg = '';
  // Own palette, light/dark following Telegram; blend Telegram's header/background with our --bg.
  const theme = () => {
    root.dataset.theme = W.colorScheme === 'dark' ? 'dark' : 'light';
    const bg = getComputedStyle(root).getPropertyValue('--bg').trim();
    try {
      if (W.isVersionAtLeast?.('6.9')) { W.setHeaderColor(bg); W.setBackgroundColor(bg); }
      if (W.isVersionAtLeast?.('7.10')) W.setBottomBarColor?.(bg);
    } catch { /* older clients */ }
  };
  theme();
  W.onEvent('themeChanged', theme);
  W.ready();
  W.expand();

  // Native back button: inside a plan → back to the overview; a view can set its own (the builder: to its plan).
  // The in-page back arrow is hidden in the Mini App (app.css: html[data-tg] .nav-back).
  W.BackButton.onClick(() => {
    const open = document.querySelector('dialog[open]');
    if (open) return open.close(); // a sheet (⚙ Asetukset, a confirmation) closes first
    if (app.backAction) return app.backAction(); // the view's own back (the builder: to its plan)
    app.startPlan = null;
    history.replaceState(null, '', location.pathname + location.search + '#home');
    app.route();
  });
  // Shown inside a plan, and while a sheet is open (also on the overview), so it can close it.
  let inPlan = !!app.view?.p; // the page may already be showing (the app didn't wait for this script)
  const paintBack = () => (inPlan || document.querySelector('dialog[open]') ? W.BackButton.show() : W.BackButton.hide());
  app.onRoute = (planId) => { inPlan = !!planId; paintBack(); };
  document.addEventListener('dialogchange', paintBack);
  paintBack();
  document.dispatchEvent(new Event('tgready')); // keyboard.js: Telegram's viewport events
}
