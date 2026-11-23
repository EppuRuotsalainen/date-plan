// Small DOM helpers, icons, toast, dialogs, sharing and the debounced saver.

const PROPS = new Set(['value', 'checked', 'selected', 'indeterminate']);

export function h(tag, props, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2), v);
    else if (PROPS.has(k)) el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(Infinity)) {
    if (kid == null || kid === false) continue;
    el.append(kid instanceof Node ? kid : String(kid));
  }
  return el;
}

/** replaceChildren that flattens arrays and skips null/false (like h()). */
export function fill(el, ...kids) {
  el.replaceChildren(...kids.flat(Infinity).filter((k) => k != null && k !== false));
  return el;
}

// Stroke icons (24×24 viewBox)
const ICONS = {
  check: 'M5 12.5l4.5 4.5L19 7.5',
  bell: 'M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9M10.3 21a1.94 1.94 0 0 0 3.4 0',
  x: 'M6 6l12 12M18 6L6 18',
  maybe: 'M9.2 9a3 3 0 1 1 4.3 2.7c-.9.4-1.5 1.2-1.5 2.2v.6M12 18h.01',
  plus: 'M12 5v14M5 12h14',
  up: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  trash: 'M4 7h16M10 11v6M14 11v6M6 7l1 12a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2l1-12M9 7V4h6v3',
  share: 'M12 3v12M7 8l5-5 5 5M5 13v6a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-6',
  copy: 'M9 9h10v10H9zM5 15V5h10',
  calendar: 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4',
  edit: 'M4 20h4L19 9l-4-4L4 16v4zM13.5 6.5l4 4',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  back: 'M15 5l-7 7 7 7',
  link: 'M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1',
  pin: 'M12 21s-7-6.2-7-11a7 7 0 0 1 14 0c0 4.8-7 11-7 11zM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5z',
  note: 'M5 4h14v16H5zM9 9h6M9 13h6',
  gear: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z',
  eye: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
  lock: 'M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3M12 14.5v2',
  speech: 'M4 5h16v11H10l-4.5 3.5V16H4z',
  send: 'M4 12l16-8-6 16-2.5-6.5L4 12z',
};
export function icon(name, cls = '') {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('class', 'ic ' + cls);
  svg.setAttribute('aria-hidden', 'true');
  const p = document.createElementNS(ns, 'path');
  p.setAttribute('d', ICONS[name] || '');
  svg.append(p);
  return svg;
}

/** The app icon (public/icon.svg) as a decorative image */
export const brandIcon = (cls = 'brand-icon', size = 24) =>
  h('img', { class: cls, src: '/icon.svg', alt: '', width: size, height: size, decoding: 'async' });

/** Icon-only button with an accessible label */
export const iconBtn = (name, label, onclick, cls = '') =>
  h('button', { type: 'button', class: 'icon-btn ' + cls, 'aria-label': label, title: label, onclick }, icon(name));

let toastTimer;
export function toast(msg, ms = 2600) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}

/**
 * Promise-based modal dialog. buttons: [{label, value, cls}]. subject: what it is about (a plan
 * title), in bold on its own line under the question, never inside quotes in the question.
 * focusTitle: open with the heading focused (no outline) instead of the first control (⚙ Asetukset).
 * Fires "dialogchange" on document ({ detail: { open } }) so the Mini App's back button can close it.
 */
export function dialog({ title, subject, body, buttons, focusTitle = false }) {
  return new Promise((resolve) => {
    const dlg = h('dialog', { class: 'dlg', 'aria-labelledby': 'dlg-title' },
      h('form', { method: 'dialog', class: 'dlg-inner' },
        title && h('h2', { id: 'dlg-title', ...(focusTitle ? { tabindex: '-1', autofocus: true } : {}) }, title),
        subject && h('p', { class: 'dlg-subject' }, h('strong', {}, subject)),
        body && (typeof body === 'string' ? h('p', {}, body) : body),
        h('div', { class: 'dlg-actions' },
          buttons.map((b) => h('button', { type: 'submit', value: String(b.value), class: 'btn ' + (b.cls || '') }, b.label)))));
    dlg.addEventListener('close', () => {
      const v = dlg.returnValue;
      dlg.remove();
      document.dispatchEvent(new CustomEvent('dialogchange', { detail: { open: !!document.querySelector('dialog[open]') } }));
      const b = buttons.find((x) => String(x.value) === v);
      resolve(b ? b.value : null);
    });
    document.body.append(dlg);
    dlg.showModal();
    if (focusTitle) dlg.querySelector('#dlg-title')?.focus({ focusVisible: false });
    document.dispatchEvent(new CustomEvent('dialogchange', { detail: { open: true } }));
  });
}
export const confirmDialog = (t, { title, subject, body, ok, danger }) =>
  dialog({ title, subject, body, buttons: [
    { label: t('common.cancel'), value: false, cls: 'ghost' },
    { label: ok, value: true, cls: danger ? 'danger' : 'primary' },
  ] }).then((v) => v === true);

export async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { return false; }
}

/** Web Share API with copy-link fallback (and a manual-copy dialog as last resort). */
export async function shareLink(t, { title, text, url }) {
  const tgApp = window.Telegram?.WebApp;
  if (tgApp?.initData && tgApp.openTelegramLink) {
    tgApp.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text || '')}`);
    return 'shared';
  }
  if (navigator.share) {
    try { await navigator.share({ title, text, url }); return 'shared'; } catch (e) { if (e?.name === 'AbortError') return 'aborted'; }
  }
  if (await copyText(url)) { toast(t('common.copied')); return 'copied'; }
  const input = h('input', { class: 'input', value: url, readonly: true, onfocus: (e) => e.target.select() });
  await dialog({ title: t('common.share'), body: h('div', {}, h('p', {}, t('common.copyFallback')), input), buttons: [{ label: t('common.close'), value: 1, cls: 'primary' }] });
  return 'manual';
}

export function downloadFile(filename, content, type) {
  const blob = new Blob([content], { type });
  const url = URL.createObjectURL(blob);
  const a = h('a', { href: url, download: filename, hidden: true });
  document.body.append(a);
  a.click();
  setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1000);
}

/** Subtle save-state indicator */
export function savedIndicator(t) {
  const el = h('span', { class: 'saved', role: 'status', 'aria-live': 'polite' });
  let hideTimer;
  return {
    el,
    set(state) {
      clearTimeout(hideTimer);
      el.dataset.state = state;
      el.textContent = state === 'idle' ? '' : t('save.' + (state === 'dirty' ? 'saving' : state));
      if (state === 'saved') hideTimer = setTimeout(() => { el.dataset.state = 'idle'; }, 2500);
    },
  };
}

/**
 * Debounced, serialised autosave. Only the latest pending value is sent; failures retry with backoff
 * (except 4xx validation errors). settle() drops pending work and waits for an in-flight save.
 */
export function makeSaver({ save, onState, delay = 700 }) {
  let timer = null, pending = undefined, inflight = null, fails = 0;
  const has = () => pending !== undefined;

  async function flush() {
    clearTimeout(timer); timer = null;
    if (inflight) { await inflight; if (has()) return flush(); return; }
    if (!has()) return;
    const data = pending; pending = undefined;
    onState('saving');
    inflight = (async () => {
      try {
        await save(data);
        fails = 0;
        onState(has() ? 'dirty' : 'saved');
      } catch (e) {
        if (!has()) pending = data;
        const permanent = e?.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
        onState('error', e);
        if (permanent) { pending = undefined; return; }
        fails++;
        timer = setTimeout(flush, Math.min(30000, 1500 * 2 ** fails));
      }
    })();
    await inflight;
    inflight = null;
    if (has() && !timer) await flush();
  }

  const onOnline = () => { if (has()) flush(); };
  const onVis = () => { if (document.visibilityState === 'hidden' && has()) flush(); };
  addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVis);

  return {
    dispose() { removeEventListener('online', onOnline); document.removeEventListener('visibilitychange', onVis); },
    schedule(data) { pending = data; onState('dirty'); clearTimeout(timer); timer = setTimeout(flush, delay); },
    flush,
    async settle() { clearTimeout(timer); timer = null; pending = undefined; if (inflight) await inflight; },
    pending: () => has() || !!inflight,
  };
}
