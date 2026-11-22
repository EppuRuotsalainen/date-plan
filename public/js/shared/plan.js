// Plan document helpers shared by the browser and the Worker.
import { todayIn, zonedToUtc } from './fmt.js';

export const LIMITS = {
  bodyBytes: 16384, questions: 10, options: 12, timeSlots: 14,
  title: 80, note: 500, label: 80, qLabel: 120, place: 120, link: 300, optNote: 300, text: 300,
  plansPerPair: 300,
};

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

export function isAnswered(q, a) {
  if (!a) return false;
  if (a.other && a.other.trim()) return true;
  if (q.kind === 'time') return q.options.length > 0 && q.options.every((o) => a.slots?.[o.id]);
  return (a.sel?.length || 0) > 0;
}
export const unansweredCount = (body, answers) =>
  answerableQuestions(body).filter((q) => !isAnswered(q, answers?.[q.id])).length;

/** Drop incomplete rows so a published plan only contains valid content. */
export function cleanBody(body) {
  return {
    note: body.note || '',
    answerBy: body.answerBy || '',
    questions: body.questions.map((q) => ({
      ...q,
      options: q.options
        .filter((o) => (q.kind === 'time' ? o.date && o.start : (o.label || '').trim()))
        .map((o) => {
          const c = { ...o };
          for (const k of ['place', 'link', 'note', 'end']) if (!c[k]) delete c[k];
          return c;
        }),
    })).filter((q) => q.options.length || (q.allowOther && q.kind !== 'time')),
  };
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
  if (state === 'confirmed' || state === 'cancelled') return state;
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
