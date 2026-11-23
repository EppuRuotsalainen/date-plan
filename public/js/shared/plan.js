// Plan document helpers shared by the browser and the Worker.
import { todayIn, zonedToUtc } from './fmt.js';

export const LIMITS = {
  bodyBytes: 16384, questions: 10, options: 12, timeSlots: 14,
  title: 80, note: 500, label: 80, qLabel: 120, place: 120, link: 300, optNote: 300, text: 300,
  plansPerPair: 300, replies: 4, minReplies: 2, replyLabel: 40, replyLabelSoft: 30,
  suggestions: 3, // her own times (time question) or own options (choice question), per question
};

export const TAGS = ['yes', 'maybe', 'no'];

/**
 * Invite = a plan with one time (date + start, optional end, place, link) and the creator's own
 * answer buttons, each tagged yes / maybe / no. The tag drives colors, summaries and lock-in;
 * the answer is stored as { reply: id, slots: { slotId: tag } } so slot-based code keeps working.
 */
export const isInvite = (body) => body?.type === 'invite';
export function inviteParts(body) {
  if (!isInvite(body)) return null;
  const q = body.questions?.[0];
  if (!q || q.kind !== 'time') return null;
  return { q, slot: q.options[0] || null, replies: q.replies || [] };
}
/**
 * Shared place / link: set once on the plan, used by every time unless that time has its own
 * ("Vain tälle ajalle"). Kuvaus (body.note) is the shared note. Activity options keep their own.
 */
export const slotPlace = (body, s) => s?.place || body?.place || '';
export const slotLink = (body, s) => s?.link || body?.link || '';

/** Her chosen reply on an invite ({ id, label, tag }) or null. */
export function chosenReply(body, answers) {
  const inv = inviteParts(body);
  const id = inv && answers?.[inv.q.id]?.reply;
  return (id && inv.replies.find((r) => r.id === id)) || null;
}

export function newId() {
  const a = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  for (const b of crypto.getRandomValues(new Uint8Array(8))) s += a[b % 36];
  return s;
}

/** Question label in the plan's language (empty label = translated default). */
export function questionLabel(t, q) {
  if (q.label) return q.label;
  if (q.kind === 'time') return t('q.time');
  if (q.role === 'activity') return t('q.activity');
  return t('q.custom');
}

/** Only questions the answerer can actually answer. */
export const answerableQuestions = (body) =>
  (body?.questions || []).filter((q) => q.options.length || q.allowOther);

/**
 * The responder's own suggestions, stored in their answers (never in the plan body):
 *   time question:   answers[q].sug = [{ id, date, start, end? }]                  (≤ LIMITS.suggestions)
 *   choice question: answers[q].own = [{ id, label, place?, link?, note? }]       (≤ LIMITS.suggestions)
 * Same shape as the plan's own times and options. answers[q].other stays: on a time question it is
 * the note to the suggestions, on a choice question older free text (still shown, no longer written).
 * Nothing here says "creator" or "answerer": a suggestion belongs to whoever's answers it is in.
 */
export const suggestedTimes = (a) => (Array.isArray(a?.sug) ? a.sug : []);
export const ownOptions = (a) => (Array.isArray(a?.own) ? a.own : []);

/** A time that ends at or before it starts ("klo 18.31–18.30"): never saved. */
export const endBeforeStart = (o) => !!(o?.start && o?.end && o.end <= o.start);
/** Any time in the plan (options of a time question) that ends before it starts. */
export const badTimes = (body) => (body?.questions || []).some((q) => q.kind === 'time' && q.options.some(endBeforeStart));
const toMin = (hhmm) => { const m = /^(\d{2}):(\d{2})$/.exec(hhmm || ''); return m ? +m[1] * 60 + +m[2] : null; };
/**
 * The end after the start moved from `from` to `to`, keeping the duration (as calendar apps do).
 * null if there's no end, or if it would run past midnight (the end then stays as it was).
 */
export function shiftedEnd(end, from, to) {
  const [e, a, b] = [toMin(end), toMin(from), toMin(to)];
  if (e == null || a == null || b == null) return null;
  const n = e + (b - a);
  if (n < 0 || n >= 24 * 60) return null;
  return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
}

/** Has this time started already (in the pair's timezone)? */
export const isPastSlot = (o, tz, now = Date.now()) => !!(o?.date && o.start) && zonedToUtc(o.date, o.start, tz) < now;

/**
 * Every time that can be locked in: the plan's own (with the answer to it: yes / maybe / no / null;
 * an invite: its reply's tag) and the responder's suggestions (suggested: true). past: already started.
 */
export function timeChoices(body, answers, { tz = 'Europe/Helsinki', now = Date.now() } = {}) {
  const q = body?.questions?.find((x) => x.kind === 'time');
  if (!q) return [];
  const a = answers?.[q.id] || {};
  return [
    ...q.options.map((o) => ({ ...o, suggested: false, answer: a.slots?.[o.id] || null, past: isPastSlot(o, tz, now) })),
    ...suggestedTimes(a).map((o) => ({ ...o, suggested: true, answer: null, past: isPastSlot(o, tz, now) })),
  ];
}

/** Activity choices: the plan's options (picked: chosen in the answers) and the responder's own (suggested: true). */
export function activityChoices(body, answers) {
  const q = body?.questions?.find((x) => x.role === 'activity');
  if (!q) return [];
  const a = answers?.[q.id] || {};
  return [
    ...q.options.map((o) => ({ ...o, suggested: false, picked: (a.sel || []).includes(o.id) })),
    ...ownOptions(a).map((o) => ({ ...o, suggested: true, picked: true })),
  ];
}

/**
 * Nothing to lock in: every one of the plan's times was answered "no" (an invite: a no-tagged
 * button) and the responder suggested no time that is still ahead. Then the creator sees
 * "Ehdota toista aikaa" / "Sulje suunnitelma" instead of the lock-in. Recomputed from the live
 * answers, so a changed answer brings the lock-in back.
 */
export function nothingLockable(body, answers, opts) {
  const all = timeChoices(body, answers, opts);
  const mine = all.filter((c) => !c.suggested);
  return mine.length > 0 && mine.every((c) => c.answer === 'no') && !all.some((c) => c.suggested && !c.past);
}

/** Every time (the plan's and the suggested ones) has started: the plan expires. No times: never. */
export function allTimesPassed(body, answers, opts) {
  const all = timeChoices(body, answers, opts);
  return all.length > 0 && all.every((c) => c.past);
}

export function isAnswered(q, a) {
  if (!a) return false;
  if (a.other && a.other.trim()) return true;
  if (q.kind === 'time' && q.replies) return !!a.reply;
  if (q.kind === 'time') return q.options.length > 0 ? q.options.every((o) => a.slots?.[o.id]) : suggestedTimes(a).length > 0;
  return (a.sel?.length || 0) > 0 || ownOptions(a).length > 0;
}
/**
 * Everything she still has to answer, one item each: every time slot without yes/maybe/no, and
 * every other question with no choice and no own text (an invite: its one reply).
 * kind 'time' → { qId, slotId }, kind 'question' → { qId }.
 */
export function unansweredItems(body, answers) {
  const items = [];
  for (const q of answerableQuestions(body)) {
    const a = answers?.[q.id] || {};
    const own = !!(a.other && a.other.trim());
    if (q.kind === 'time' && q.replies) { if (!a.reply) items.push({ kind: 'question', qId: q.id }); continue; }
    if (q.kind === 'time' && q.options.length) {
      for (const o of q.options) if (!a.slots?.[o.id]) items.push({ kind: 'time', qId: q.id, slotId: o.id });
      continue;
    }
    // incl. a time question with only "another time": her suggested times answer it
    if (!(a.sel?.length) && !ownOptions(a).length && !suggestedTimes(a).length && !own) items.push({ kind: 'question', qId: q.id });
  }
  return items;
}
/** { times, questions, items } for the progress line and the send check. */
export function unansweredSummary(body, answers) {
  const items = unansweredItems(body, answers);
  return { times: items.filter((i) => i.kind === 'time').length, questions: items.filter((i) => i.kind === 'question').length, items };
}
export const unansweredCount = (body, answers) => unansweredItems(body, answers).length;

/** Drop incomplete rows so a published plan only contains valid content. */
export function cleanBody(body) {
  const out = {
    note: body.note || '',
    answerBy: body.answerBy || '',
    questions: body.questions.map((q) => ({
      ...q,
      ...(q.replies ? { replies: q.replies.map((r) => ({ ...r, label: (r.label || '').trim() })).filter((r) => r.label) } : {}),
      options: q.options
        .filter((o) => (q.kind === 'time' ? o.date && o.start : (o.label || '').trim()))
        .map((o) => {
          const c = { ...o };
          for (const k of ['place', 'link', 'note', 'end']) if (!c[k]) delete c[k];
          return c;
        }),
    })).filter((q) => q.options.length || (q.allowOther && q.kind !== 'time')),
  };
  if (body.place) out.place = body.place;
  if (body.link) out.link = body.link;
  if (body.shareVer) out.shareVer = body.shareVer;
  if (body.reminders) out.reminders = body.reminders;
  if (isInvite(body)) { out.type = 'invite'; out.autoConfirm = !!body.autoConfirm; }
  return out;
}

/** Normalise "www.foo.fi" → "https://www.foo.fi"; returns '' if unusable. */
export function normalizeLink(s) {
  s = (s || '').trim();
  if (!s) return '';
  if (!/^[a-z]+:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    return u.protocol === 'https:' ? u.href : '';
  } catch { return ''; }
}

/** Overview status derived from plan state + the answerer's response. */
export function derivedStatus(state, responseStatus, hasAnswers, ready = false) {
  if (state === 'draft') return ready ? 'ready' : 'draft';
  if (state === 'confirmed' || state === 'cancelled' || state === 'closed' || state === 'expired') return state;
  if (responseStatus === 'final' || responseStatus === 'updated') return responseStatus;
  return hasAnswers ? 'in_progress' : 'waiting';
}

/** Things that are already in the past (warned about before sending). */
export function pastIssues(body, tz, now = Date.now()) {
  const today = todayIn(tz, now);
  const answerByPast = !!(body?.answerBy && body.answerBy < today);
  const tq = body?.questions?.find((q) => q.kind === 'time');
  const pastSlots = (tq?.options || []).filter((o) => o.date && o.start && zonedToUtc(o.date, o.start, tz) < now);
  return { answerByPast, pastSlots };
}
