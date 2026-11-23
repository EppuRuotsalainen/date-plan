// Editing formatted text in a plain <textarea> (no rich-text editor):
//   fmtShortcuts(ta, tp)   Ctrl/Cmd+B, Ctrl/Cmd+I, Ctrl/Cmd+K on that field only
//   fmtEditor(ta, t, tp)   B / I / link toolbar + "Kirjoita / Esikatsele" toggle around the field;
//                          on phones the toolbar floats just above the keyboard while the field
//                          has focus (positioned from visualViewport)
// t: UI language (labels), tp: plan language (inserted placeholder words).
import { h, icon } from './ui.js';
import { richBlocks } from './rich.js';

/** The three actions, shared by the toolbar and the shortcuts. */
function fmtActions(ta, tp) {
  const done = () => { ta.focus(); ta.dispatchEvent(new Event('input', { bubbles: true })); };
  const range = () => [ta.selectionStart ?? ta.value.length, ta.selectionEnd ?? ta.value.length];
  const wrap = (before, after) => () => {
    const [a, b] = range();
    const sel = ta.value.slice(a, b) || tp('b.fmtText');
    ta.setRangeText(before + sel + after, a, b, 'end');
    ta.setSelectionRange(a + before.length, a + before.length + sel.length); // the inner text stays selected
    done();
  };
  const link = () => {
    const [a, b] = range();
    const sel = ta.value.slice(a, b).trim();
    if (/^https:\/\//i.test(sel)) { // a URL is selected: give it a text
      const label = tp('b.fmtLinkText');
      ta.setRangeText(`[${label}](${sel})`, a, b, 'end');
      ta.setSelectionRange(a + 1, a + 1 + label.length);
    } else { // text (or nothing) is selected: "https://" is selected, so typing or pasting replaces it
      const label = sel || tp('b.fmtLinkText');
      ta.setRangeText(`[${label}](https://)`, a, b, 'end');
      const start = a + label.length + 3; // after "[label]("
      ta.setSelectionRange(start, start + 'https://'.length);
    }
    done();
  };
  return { bold: wrap('**', '**'), italic: wrap('*', '*'), link };
}

/** Ctrl/Cmd+B / I / K in this field only (the browser's own shortcuts work everywhere else). */
export function fmtShortcuts(ta, tp) {
  const act = fmtActions(ta, tp);
  ta.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || e.shiftKey) return;
    const fn = { b: act.bold, i: act.italic, k: act.link }[e.key.toLowerCase()];
    if (fn) { e.preventDefault(); fn(); }
  });
  return act;
}

const isPhone = () => matchMedia('(pointer: coarse)').matches;

/** On phones: while the field has focus, pin the toolbar to the top edge of the keyboard. */
function floatAboveKeyboard(bar, slot, ta) {
  const vv = window.visualViewport;
  if (!vv) return;
  const place = () => {
    if (document.activeElement !== ta || !isPhone()) return;
    slot.style.minHeight = `${slot.offsetHeight || bar.offsetHeight}px`; // keep the layout from jumping
    bar.classList.add('floating');
    bar.style.top = `${Math.round(vv.offsetTop + vv.height - bar.offsetHeight)}px`;
  };
  const reset = () => { bar.classList.remove('floating'); bar.style.top = ''; slot.style.minHeight = ''; };
  ta.addEventListener('focus', () => { place(); setTimeout(place, 350); });
  ta.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== ta) reset(); }, 0));
  vv.addEventListener('resize', place);
  vv.addEventListener('scroll', place);
}

/** Toolbar + "Kirjoita / Esikatsele" around a textarea. Returns the element that replaces it. */
export function fmtEditor(ta, t, tp) {
  const act = fmtShortcuts(ta, tp);
  const keep = (e) => e.preventDefault(); // tapping a button must not take the focus (and keyboard) away
  const btn = (label, cls, onclick, content) => h('button', { type: 'button', class: 'fmt-btn ' + cls, 'aria-label': label, title: label, onmousedown: keep, onclick }, content);
  const bar = h('div', { class: 'fmt-bar', role: 'toolbar', 'aria-label': t('b.fmtBar') },
    btn(`${t('b.fmtBold')} (Ctrl/⌘+B)`, 'fmt-b', act.bold, 'B'),
    btn(`${t('b.fmtItalic')} (Ctrl/⌘+I)`, 'fmt-i', act.italic, 'I'),
    btn(`${t('b.fmtLink')} (Ctrl/⌘+K)`, 'fmt-a', act.link, icon('link')));
  const slot = h('div', { class: 'fmt-bar-slot' }, bar);
  floatAboveKeyboard(bar, slot, ta);

  const preview = h('div', { class: 'fmt-preview rich', hidden: true, 'aria-live': 'polite' });
  const modeBtn = (key, on) => h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(on), onclick: () => setMode(key) }, t(key === 'write' ? 'b.fmtWrite' : 'b.fmtPreview'));
  const writeBtn = modeBtn('write', true), previewBtn = modeBtn('preview', false);
  function setMode(mode) {
    const show = mode === 'preview';
    writeBtn.setAttribute('aria-pressed', String(!show));
    previewBtn.setAttribute('aria-pressed', String(show));
    if (show) preview.replaceChildren(...(ta.value.trim() ? richBlocks(ta.value) : [h('p', { class: 'muted' }, t('b.fmtEmpty'))]));
    preview.hidden = !show;
    ta.hidden = show;
    bar.hidden = show;
    if (!show) ta.focus();
  }
  return h('div', { class: 'fmt-editor' },
    h('div', { class: 'fmt-head' }, slot, h('div', { class: 'seg seg-small', role: 'group', 'aria-label': t('b.fmtMode') }, writeBtn, previewBtn)),
    ta, preview);
}
