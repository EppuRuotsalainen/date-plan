// Telegram Mini App boot (v1.5). Loaded only for /?tg=1 URLs (bot "Open" buttons).
// Identity = Telegram initData, verified by the Worker (HMAC with the bot token). No link token.
import { app } from './state.js';

function loadScript(src) {
  return new Promise((resolve) => {
    const s = document.createElement('script');
    s.src = src;
    s.onload = resolve;
    s.onerror = resolve;
    document.head.append(s);
  });
}

export async function initTelegram(qs) {
  await loadScript('https://telegram.org/js/telegram-web-app.js');
  const W = window.Telegram?.WebApp;
  if (!W?.initData) return; // opened in a normal browser: fall back to link tokens

  app.tg = W;
  app.initData = W.initData;
  app.startPlan = qs.get('p') || W.initDataUnsafe?.start_param || null;
  app.startSection = qs.get('s') || null; // 'suggest': the bot's "Ehdota muuta aikaa" button
  // Drop Telegram's #tgWebAppData… fragment; our router uses the fragment.
  history.replaceState(null, '', location.pathname + location.search);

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
  let inPlan = false;
  const paintBack = () => (inPlan || document.querySelector('dialog[open]') ? W.BackButton.show() : W.BackButton.hide());
  app.onRoute = (planId) => { inPlan = !!planId; paintBack(); };
  document.addEventListener('dialogchange', paintBack);
}
