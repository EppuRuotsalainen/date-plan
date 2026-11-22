// Server-side validation and hard caps. Everything stored passes through here.
import { parseDate } from '../public/js/shared/fmt.js';
import { LIMITS } from '../public/js/shared/plan.js';
import { HttpError } from './http.js';

export { LIMITS };

const bad = (field) => { throw new HttpError(400, 'invalid', { field }); };
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const OPT_ID = /^[A-Za-z0-9]{1,12}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

export function str(v, max, field, { multiline = false } = {}) {
  if (v == null) return '';
  if (typeof v !== 'string') bad(field);
  let s = v.replace(CTRL, '');
  s = multiline ? s.replace(/\r\n?/g, '\n') : s.replace(/\s+/g, ' ');
  s = s.trim();
  if (s.length > max) bad(field);
  return s;
}

function link(v, field) {
  const s = str(v, LIMITS.link, field);
  if (!s) return '';
  let u;
  try { u = new URL(s); } catch { bad(field); }
  if (u.protocol !== 'https:' || u.href.length > LIMITS.link) bad(field);
  return u.href;
}

export const lang = (v, field = 'lang') => (v === 'fi' || v === 'en' ? v : bad(field));

/**
 * Validate a plan from the builder. strict = published plan (complete content required);
 * non-strict = draft (empty labels / dates allowed so the builder can round-trip).
 */
export function validatePlan(input, { strict }) {
  if (!isObj(input)) bad('plan');
  const out = { lang: lang(input.lang), title: str(input.title, LIMITS.title, 'title') };
  const b = input.body;
  if (!isObj(b)) bad('body');
  const note = str(b.note, LIMITS.note, 'note', { multiline: true });
  let answerBy = '';
  if (b.answerBy) {
    if (!parseDate(b.answerBy)) bad('answerBy');
    answerBy = b.answerBy;
  }
  if (!Array.isArray(b.questions) || b.questions.length > LIMITS.questions) bad('questions');

  const ids = new Set();
  const uid = (id, f) => {
    if (typeof id !== 'string' || !OPT_ID.test(id) || ids.has(id)) bad(f);
    ids.add(id);
    return id;
  };
  let hasTime = false, hasActivity = false;

  const questions = b.questions.map((q, i) => {
    const f = `q${i}`;
    if (!isObj(q)) bad(f);
    const kind = q.kind === 'time' || q.kind === 'choice' ? q.kind : bad(f + '.kind');
    const oq = {
      id: uid(q.id, f + '.id'),
      kind,
      label: str(q.label, LIMITS.qLabel, f + '.label'),
      multi: kind === 'choice' && q.multi === true,
      allowOther: q.allowOther === true,
      options: [],
    };
    if (kind === 'time') { if (hasTime) bad(f + '.kind'); hasTime = true; }
    if (kind === 'choice' && q.role === 'activity') {
      if (hasActivity) bad(f + '.role');
      hasActivity = true;
      oq.role = 'activity';
    }
    const max = kind === 'time' ? LIMITS.timeSlots : LIMITS.options;
    if (!Array.isArray(q.options) || q.options.length > max) bad(f + '.options');
    oq.options = q.options.map((o, j) => {
      const fo = `${f}.o${j}`;
      if (!isObj(o)) bad(fo);
      const opt = { id: uid(o.id, fo + '.id') };
      if (kind === 'time') {
        for (const k of ['date', 'start']) {
          const v = o[k] || '';
          if (v === '' && !strict) { opt[k] = ''; continue; }
          if (k === 'date' ? !parseDate(v) : !TIME.test(v)) bad(`${fo}.${k}`);
          opt[k] = v;
        }
        if (o.end) { if (!TIME.test(o.end)) bad(fo + '.end'); opt.end = o.end; }
      } else {
        opt.label = str(o.label, LIMITS.label, fo + '.label');
        if (strict && !opt.label) bad(fo + '.label');
      }
      const place = str(o.place, LIMITS.place, fo + '.place');
      if (place) opt.place = place;
      const l = link(o.link, fo + '.link');
      if (l) opt.link = l;
      const n = str(o.note, LIMITS.optNote, fo + '.note', { multiline: true });
      if (n) opt.note = n;
      return opt;
    });
    return oq;
  });

  if (strict) {
    if (!out.title) bad('title');
    if (!questions.some((q) => q.options.length)) bad('questions');
  }
  out.body = { note, answerBy, questions };
  return out;
}

/** Validate answers against the plan body. Unknown questions/options (stale after edits) are dropped. */
export function validateAnswers(body, input) {
  if (!isObj(input)) bad('answers');
  const out = {};
  for (const q of body.questions) {
    if (!Object.prototype.hasOwnProperty.call(input, q.id)) continue;
    const a = input[q.id];
    const f = 'answers.' + q.id;
    if (a == null) continue;
    if (!isObj(a)) bad(f);
    const ans = {};
    if (q.kind === 'time') {
      if (a.slots != null) {
        if (!isObj(a.slots)) bad(f);
        const slots = {};
        for (const o of q.options) {
          const v = a.slots[o.id];
          if (v == null) continue;
          if (v !== 'yes' && v !== 'maybe' && v !== 'no') bad(f);
          slots[o.id] = v;
        }
        if (Object.keys(slots).length) ans.slots = slots;
      }
    } else if (a.sel != null) {
      if (!Array.isArray(a.sel) || a.sel.length > LIMITS.options) bad(f);
      const sel = q.options.map((o) => o.id).filter((id) => a.sel.includes(id));
      if (!q.multi && sel.length > 1) bad(f);
      if (sel.length) ans.sel = sel;
    }
    if (q.allowOther && a.other != null) {
      const o = str(a.other, LIMITS.text, f + '.other', { multiline: true });
      if (o) ans.other = o;
    }
    if (Object.keys(ans).length) out[q.id] = ans;
  }
  return out;
}
