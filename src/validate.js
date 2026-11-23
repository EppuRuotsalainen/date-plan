// Server-side validation and hard caps. Everything stored passes through here.
import { parseDate } from '../public/js/shared/fmt.js';
import { LIMITS, TAGS, isPastSlot } from '../public/js/shared/plan.js';
import { visibleLength, rawCap } from '../public/js/shared/richtext.js';
import { KINDS as REMINDER_KINDS, MAX_AT as REMINDER_MAX, WHO as REMINDER_WHO } from '../public/js/shared/reminders.js';
import { HttpError } from './http.js';

export { LIMITS };

const bad = (field) => { throw new HttpError(400, 'invalid', { field }); };
// eslint-disable-next-line no-control-regex
const CTRL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const OPT_ID = /^[A-Za-z0-9]{1,12}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);

/**
 * Formatted text (description, option notes, lock-in note): the cap counts what a reader sees
 * (markers and link URLs don't count); the raw text may be up to 3× the cap.
 */
export function richText(v, cap, field) {
  const s = str(v, rawCap(cap), field, { multiline: true });
  if (visibleLength(s) > cap) bad(field);
  return s;
}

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
 * Reminder settings: { at: [preset…] (0–2, no repeats), who } for a plan, { on, at } for a member's own.
 * at comes back in the presets' own order.
 */
export function reminderInput(v, field, { member = false } = {}) {
  if (!isObj(v)) bad(field);
  if (!Array.isArray(v.at) || v.at.length > REMINDER_MAX || new Set(v.at).size !== v.at.length || v.at.some((k) => !REMINDER_KINDS.includes(k))) bad(field + '.at');
  const out = { at: REMINDER_KINDS.filter((k) => v.at.includes(k)) };
  if (member) { if (typeof v.on !== 'boolean') bad(field + '.on'); out.on = v.on; } else { if (!REMINDER_WHO.includes(v.who)) bad(field + '.who'); out.who = v.who; }
  return out;
}

/** date / start (required when strict) and an optional end after the start: a plan's time or a suggested one. */
function timeFields(o, fo, strict, out) {
  for (const k of ['date', 'start']) {
    const v = o[k] || '';
    if (v === '' && !strict) { out[k] = ''; continue; }
    if (k === 'date' ? !parseDate(v) : !TIME.test(v)) bad(`${fo}.${k}`);
    out[k] = v;
  }
  if (o.end) { if (!TIME.test(o.end)) bad(fo + '.end'); out.end = o.end; }
  // an end at or before the start ("klo 18.31–18.30") is refused everywhere a time is saved
  if (out.end && out.start && out.end <= out.start) bad(fo + '.end');
  return out;
}

/** An option's place / link / note (the plan's options and suggested ones). */
function optionExtras(o, fo, out) {
  const place = str(o.place, LIMITS.place, fo + '.place');
  if (place) out.place = place;
  const l = link(o.link, fo + '.link');
  if (l) out.link = l;
  const n = richText(o.note, LIMITS.optNote, fo + '.note');
  if (n) out.note = n;
  return out;
}

/**
 * Validate a plan from the builder. strict = published plan (complete content required);
 * non-strict = draft (empty labels / dates allowed so the builder can round-trip).
 */
export function validatePlan(input, { strict }) {
  if (!isObj(input)) bad('plan');
  const out = { lang: lang(input.lang), title: str(input.title, LIMITS.title, 'title') };
  const b = input.body;
  if (!isObj(b)) bad('body');
  const note = richText(b.note, LIMITS.note, 'note');
  let answerBy = '';
  if (b.answerBy) {
    if (!parseDate(b.answerBy)) bad('answerBy');
    answerBy = b.answerBy;
  }
  if (!Array.isArray(b.questions) || b.questions.length > LIMITS.questions) bad('questions');
  if (b.type != null && b.type !== 'invite') bad('type');
  const invite = b.type === 'invite';
  if (invite && (b.questions.length !== 1 || b.questions[0]?.kind !== 'time' || !Array.isArray(b.questions[0].options) || b.questions[0].options.length !== 1)) bad('invite');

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
      if (kind === 'time') timeFields(o, fo, strict, opt);
      else {
        opt.label = str(o.label, LIMITS.label, fo + '.label');
        if (strict && !opt.label) bad(fo + '.label');
      }
      return optionExtras(o, fo, opt);
    });
    if (invite) oq.replies = replies(q.replies, f, strict, uid);
    return oq;
  });

  if (strict) {
    if (!out.title) bad('title');
    if (!questions.some((q) => q.options.length)) bad('questions');
  }
  out.body = { note, answerBy, questions };
  // shared place / link for all times (a time's own place/link overrides them)
  const place = str(b.place, LIMITS.place, 'place');
  if (place) out.body.place = place;
  const sharedLink = link(b.link, 'link');
  if (sharedLink) out.body.link = sharedLink;
  // public card link version: kept through edits/reschedules so a revoked link stays revoked
  if (Number.isInteger(b.shareVer) && b.shareVer > 1 && b.shareVer < 1e6) out.body.shareVer = b.shareVer;
  if (invite) { out.body.type = 'invite'; out.body.autoConfirm = b.autoConfirm === true; }
  if (b.reminders != null) out.body.reminders = reminderInput(b.reminders, 'reminders');
  return out;
}

/** Invite answer buttons: 2–4 (drafts: up to 4), short labels, each tagged yes / maybe / no; at least one yes. */
function replies(list, f, strict, uid) {
  if (!Array.isArray(list) || list.length > LIMITS.replies || (strict && list.length < LIMITS.minReplies)) bad(f + '.replies');
  const out = list.map((r, j) => {
    const fr = `${f}.r${j}`;
    if (!isObj(r)) bad(fr);
    const label = str(r.label, LIMITS.replyLabel, fr + '.label');
    if (strict && !label) bad(fr + '.label');
    if (!TAGS.includes(r.tag)) bad(fr + '.tag');
    return { id: uid(r.id, fr + '.id'), label, tag: r.tag };
  });
  if (strict && !out.some((r) => r.tag === 'yes')) bad(f + '.replies');
  return out;
}

/** Every id in a plan body (questions, options, invite replies): suggestions may not reuse them. */
function bodyIds(body) {
  const ids = new Set();
  for (const q of body.questions || []) {
    ids.add(q.id);
    for (const o of q.options || []) ids.add(o.id);
    for (const r of q.replies || []) ids.add(r.id);
  }
  return ids;
}

/**
 * Her own suggestions on one question (only where the plan allows another answer): ≤ 3, complete,
 * ids unique across the plan and her answers. A suggested time may not be in the past, unless it
 * was saved before unchanged (a stored suggestion whose time has since passed is kept).
 */
function suggestions(list, f, kind, ids, prev, { tz, now }) {
  if (list == null) return null;
  if (!Array.isArray(list) || list.length > LIMITS.suggestions) bad(f);
  const out = list.map((o, j) => {
    const fo = `${f}${j}`;
    if (!isObj(o) || typeof o.id !== 'string' || !OPT_ID.test(o.id) || ids.has(o.id)) bad(fo);
    ids.add(o.id);
    if (kind === 'time') {
      const t = timeFields(o, fo, true, { id: o.id });
      const was = (prev || []).find((p) => p.id === t.id);
      if (isPastSlot(t, tz, now) && !(was && was.date === t.date && was.start === t.start)) bad(fo + '.past');
      return t;
    }
    const label = str(o.label, LIMITS.label, fo + '.label');
    if (!label) bad(fo + '.label');
    return optionExtras(o, fo, { id: o.id, label });
  });
  return out.length ? out : null;
}

/**
 * Validate answers against the plan body. Unknown questions/options (stale after edits) are dropped.
 * prev: the stored answers (for suggested times that have passed since). tz: the pair's timezone.
 */
export function validateAnswers(body, input, { prev = {}, tz = 'Europe/Helsinki', now = Date.now() } = {}) {
  if (!isObj(input)) bad('answers');
  const out = {};
  const ids = bodyIds(body);
  for (const q of body.questions) {
    if (!Object.prototype.hasOwnProperty.call(input, q.id)) continue;
    const a = input[q.id];
    const f = 'answers.' + q.id;
    if (a == null) continue;
    if (!isObj(a)) bad(f);
    const ans = {};
    if (q.kind === 'time' && q.replies) {
      // Invite: the chosen button decides the slot answer (its tag); client-sent slots are ignored.
      if (a.reply != null) {
        if (typeof a.reply !== 'string') bad(f);
        const r = q.replies.find((x) => x.id === a.reply); // a deleted button → answer dropped
        if (r) {
          ans.reply = r.id;
          if (q.options[0]) ans.slots = { [q.options[0].id]: r.tag };
        }
      }
    } else if (q.kind === 'time') {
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
    if (q.allowOther) {
      const key = q.kind === 'time' ? 'sug' : 'own';
      const list = suggestions(a[key], `${f}.${key}`, q.kind, ids, prev?.[q.id]?.[key], { tz, now });
      if (list) ans[key] = list;
    }
    if (Object.keys(ans).length) out[q.id] = ans;
  }
  return out;
}
