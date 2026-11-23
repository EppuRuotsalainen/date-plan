// Editors for times and options, shared by the builder (my plan) and the answer form (her own
// suggestions). Same fields, same limits and the same link handling, so a time or option she
// suggests has exactly the shape of mine (and, in v2, her own builder is the same builder).
//
//   const ed = makeEditors({ t, tp, changed });
//   ed.timeEditor(o, { tools })     date + start + end with a caption ("la 6.12. klo 18.00")
//   ed.optionEditor(o, { tools })   label + collapsible place / link / note
//   ed.text / ed.field / ed.linkField / ed.details   the building blocks
//
// t: UI language; tp(): plan language (placeholders); changed(): called after every edit.
// The editors write straight into `o`.
import { h } from './ui.js';
import { fmtSlot } from './shared/fmt.js';
import { normalizeLink, LIMITS, endBeforeStart, shiftedEnd } from './shared/plan.js';
import { rawCap } from './shared/richtext.js';
import { fmtShortcuts } from './fmt-edit.js';

const GROW_MAX = 240;
const grownLen = new WeakMap();
/** Fit a textarea to its text (up to GROW_MAX px, then it scrolls). Growing never collapses the
 *  field first; shrinking does, and puts the page back if that moved it, so the focused field and
 *  its caret stay put. */
export function autoGrow(ta) {
  const shorter = ta.value.length < (grownLen.get(ta) ?? Infinity);
  grownLen.set(ta, ta.value.length);
  if (shorter || !ta.style.height) {
    const x = scrollX, y = scrollY;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight + 2, GROW_MAX) + 'px';
    if (scrollX !== x || scrollY !== y) scrollTo(x, y);
  } else if (ta.scrollHeight > ta.clientHeight) {
    ta.style.height = Math.min(ta.scrollHeight + 2, GROW_MAX) + 'px';
  }
  ta.style.overflowY = ta.scrollHeight > ta.clientHeight ? 'auto' : ''; // at the cap: scrollable, so the caret stays reachable
}

let uid = 0;
export const nid = (p) => `${p}-${++uid}`;

export function makeEditors({ t, tp = () => t, changed }) {
  const field = (label, input, hint) => h('div', { class: 'field' }, h('label', { for: input.id }, label, hint && h('span', { class: 'opt-hint' }, ' · ', hint)), input);

  function text(value, set, { ph = '', max = 80, multiline = false, cls = '', label } = {}) {
    return h(multiline ? 'textarea' : 'input', {
      id: nid('f'), class: 'input ' + cls, value: value || '', placeholder: ph, maxlength: max,
      'aria-label': label, rows: multiline ? 1 : null, type: multiline ? null : 'text', autocomplete: 'off',
      oninput: (e) => { set(e.target.value); if (multiline) autoGrow(e.target); changed(); },
    });
  }

  function linkField(o) {
    const input = text(o.link, (v) => { o.link = v; }, { ph: 'https://…', max: LIMITS.link });
    input.type = 'url'; input.inputMode = 'url';
    input.addEventListener('blur', () => {
      const n = normalizeLink(input.value);
      input.setCustomValidity(input.value && !n ? t('b.linkInvalid') : '');
      if (input.value && !n) input.reportValidity();
      o.link = n; if (n) input.value = n;
      changed();
    });
    return input;
  }

  /** Place / link / note behind a summary. placeholders: values shown when empty (the plan's shared ones). */
  function details(o, { summary = t('common.details'), placeholders = {} } = {}) {
    const open = !!(o.place || o.link || o.note);
    const link = linkField(o);
    if (placeholders.link) link.placeholder = placeholders.link;
    const note = text(o.note, (v) => { o.note = v; }, { max: rawCap(LIMITS.optNote), multiline: true });
    fmtShortcuts(note, tp()); // formatted field: Ctrl/Cmd+B / I / K
    return h('details', { class: 'opt-details', open },
      h('summary', {}, summary),
      h('div', { class: 'details-grid' },
        field(t('b.place'), text(o.place, (v) => { o.place = v; }, { max: LIMITS.place, ph: placeholders.place || '' })),
        field(t('b.link'), link),
        field(t('b.optNote'), note)));
  }

  /**
   * The caption + date / start / end grid (no list item around it) + the "Päättyy ennen alkua" warning.
   * Moving the start moves the end with it (same duration). min: earliest date allowed.
   * emptyLabel: caption until a date is set (e.g. "Uusi aika"); without it "—".
   */
  function timeFields(o, { min, onChange, emptyLabel } = {}) {
    const caption = h('div', { class: 'slot-caption' });
    const paint = () => {
      caption.textContent = o.date && o.start ? fmtSlot(t, t.lang, o)
        : emptyLabel ? (o.date ? fmtSlot(t, t.lang, { date: o.date }) : emptyLabel) : '—';
    };
    const warn = h('p', { class: 'notice warn time-warn', role: 'alert', hidden: true }, t('b.endBeforeStart'));
    const check = () => {
      const bad = endBeforeStart(o);
      warn.hidden = !bad;
      end.setAttribute('aria-invalid', String(bad));
      end.setCustomValidity(bad ? t('b.endBeforeStart') : '');
    };
    const upd = () => { paint(); check(); onChange?.(); changed(); };
    paint();
    const date = h('input', { type: 'date', class: 'input', value: o.date || '', min, 'aria-label': t('b.date'), required: true, onchange: (e) => { o.date = e.target.value; upd(); } });
    const start = h('input', { type: 'time', class: 'input', value: o.start || '', step: 300, 'aria-label': t('b.start'), required: true, onchange: (e) => {
      const moved = shiftedEnd(o.end, o.start, e.target.value); // the end follows (same duration)
      o.start = e.target.value;
      if (moved) { o.end = moved; end.value = moved; }
      upd();
    } });
    const end = h('input', { type: 'time', class: 'input', value: o.end || '', step: 300, 'aria-label': t('b.end'), onchange: (e) => { o.end = e.target.value; upd(); } });
    check();
    const grid = h('div', { class: 'time-grid' },
      h('label', { class: 'mini' }, h('span', {}, t('b.date')), date),
      h('label', { class: 'mini' }, h('span', {}, t('b.start')), start),
      h('label', { class: 'mini' }, h('span', {}, t('b.end')), end));
    return { caption, grid, date, warn };
  }

  /** One time as a list item: caption + tools on top, the grid, then `after` (e.g. details). */
  function timeEditor(o, { tools = null, after = null, min, onChange, emptyLabel, cls = '' } = {}) {
    const { caption, grid, warn } = timeFields(o, { min, onChange, emptyLabel });
    return h('li', { class: 'b-item ' + cls }, h('div', { class: 'b-item-head' }, caption, tools), grid, warn, after);
  }

  /** One option as a list item: the label + tools on top, then its place / link / note. */
  function optionEditor(o, { tools = null, cls = '', ph } = {}) {
    const label = ph || tp()('b.optionPh');
    return h('li', { class: 'b-item ' + cls },
      h('div', { class: 'b-item-head' },
        text(o.label, (v) => { o.label = v; }, { ph: label, max: LIMITS.label, label }),
        tools),
      details(o));
  }

  return { field, text, linkField, details, timeFields, timeEditor, optionEditor };
}
