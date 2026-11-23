// On-screen keyboard handling (iPhone Safari/Chrome, Android, Telegram Mini App).
// While a text field is focused, the sticky bottom bars (send bar, builder actions) drop into the
// page flow (html.kb-open) so they can't cover the field, and the field is kept in view above the
// keyboard using visualViewport and, inside Telegram, viewportChanged / viewportStableHeight.
import { app } from './state.js';

const NOT_TEXT = new Set(['checkbox', 'radio', 'button', 'submit', 'reset', 'range', 'color', 'file', 'image', 'hidden']);
const isText = (el) => !!el && (el.tagName === 'TEXTAREA' || el.isContentEditable || (el.tagName === 'INPUT' && !NOT_TEXT.has(el.type)));
const MARGIN = 24;

export function initKeyboard() {
  const root = document.documentElement;
  const vv = window.visualViewport;
  const focused = () => (isText(document.activeElement) ? document.activeElement : null);

  function ensureVisible() {
    const el = focused();
    if (!el) return;
    const top = vv ? vv.offsetTop : 0;
    let height = vv ? vv.height : innerHeight;
    const stable = app.tg?.viewportStableHeight;
    if (stable > 0) height = Math.min(height, stable); // Mini App: Telegram's own visible area
    const r = el.getBoundingClientRect();
    const bar = document.querySelector('.fmt-bar.floating'); // the formatting toolbar above the keyboard
    const minTop = top + MARGIN, maxBottom = top + height - MARGIN - (bar ? bar.offsetHeight : 0);
    if (r.bottom > maxBottom && r.top - (r.bottom - maxBottom) >= minTop) scrollBy(0, r.bottom - maxBottom);
    else if (r.top < minTop || r.bottom > maxBottom) scrollBy(0, r.top - minTop); // taller than the view: show its top
  }
  let timer;
  const soon = (ms = 60) => { clearTimeout(timer); timer = setTimeout(ensureVisible, ms); };

  document.addEventListener('focusin', (e) => {
    if (!isText(e.target)) return;
    root.classList.add('kb-open');
    soon();
    setTimeout(ensureVisible, 350); // after the keyboard animation, where no resize event follows
  });
  document.addEventListener('focusout', () => {
    // focus moving between fields keeps the bar out of the way
    setTimeout(() => { if (!focused()) root.classList.remove('kb-open'); }, 0);
  });
  // Auto-growing textareas: re-check only when the field's height changed. Scrolling the page while
  // typing is what can leave iOS drawing the caret away from the text.
  // (Checked after the field's own input handler has resized it.)
  const heights = new WeakMap();
  document.addEventListener('focusin', (e) => { if (e.target.tagName === 'TEXTAREA') heights.set(e.target, e.target.offsetHeight); });
  let growTimer;
  document.addEventListener('input', (e) => {
    const ta = e.target;
    if (ta.tagName !== 'TEXTAREA') return;
    clearTimeout(growTimer);
    growTimer = setTimeout(() => {
      if (heights.get(ta) === ta.offsetHeight) return;
      heights.set(ta, ta.offsetHeight);
      ensureVisible();
    }, 60);
  }, true);
  vv?.addEventListener('resize', () => soon());
  // Telegram's viewport events, once its script is there (the Mini App doesn't wait for it)
  const attachTg = () => app.tg?.onEvent?.('viewportChanged', (e) => { if (!e || e.isStateStable) soon(); });
  if (app.tg) attachTg(); else document.addEventListener('tgready', attachTg, { once: true });
}
