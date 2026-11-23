// Reminders in Telegram: when they go out and to whom. Shared by the cron (src/reminders.js), the
// plan view and the tests, so what the plan view shows is exactly what the cron sends.
//
// Presets (up to 2 per plan):  eve18 = the day before at 18:00 · morn9 = the same day at 09:00 ·
//                              2h / 1h = that long before the start. All in the pair's time zone.
// Who:  'both' | 'creator' | 'answerer' (set by the plan's creator). A member's own "off", or a
//       Telegram they haven't connected / paused, always wins.
import { zonedToUtc, addDays } from './fmt.js';

export const KINDS = ['eve18', 'morn9', '2h', '1h'];
export const MAX_AT = 2;
export const WHO = ['both', 'creator', 'answerer'];
export const LOOKAHEAD_MS = 32 * 3600e3;   // eve18 can be ~30 h before the start (DST included)
export const LATE_GRACE_MS = 20 * 60e3;    // a late cron may still send this much after the moment
// the same morning at 9: for members without a saved setting, new plans, and plans from before reminders
export const DEFAULT_MEMBER = Object.freeze({ on: true, at: ['morn9'] });
export const DEFAULT_PLAN = Object.freeze({ at: ['morn9'], who: 'both' });

const parse = (v) => { if (v && typeof v === 'object') return v; try { return v ? JSON.parse(v) : null; } catch { return null; } };
const cleanAt = (at) => (Array.isArray(at) ? KINDS.filter((k) => at.includes(k)).slice(0, MAX_AT) : null);

/** A member's own settings (stored JSON or object) with defaults. */
export function memberReminders(raw) {
  const v = parse(raw);
  return { on: v?.on !== false, at: cleanAt(v?.at) ?? [...DEFAULT_MEMBER.at] };
}
/** A plan's reminder settings with defaults (plans from before reminders: DEFAULT_PLAN, the same morning, both). */
export function planReminders(body) {
  const v = body?.reminders;
  return { at: cleanAt(v?.at) ?? [...DEFAULT_PLAN.at], who: WHO.includes(v?.who) ? v.who : DEFAULT_PLAN.who };
}

/** When a preset fires (UTC ms) for a plan starting c.date c.start in tz. */
export function reminderMoment(kind, c, tz) {
  const start = zonedToUtc(c.date, c.start, tz);
  if (kind === 'eve18') return zonedToUtc(addDays(c.date, -1), '18:00', tz);
  if (kind === 'morn9') return zonedToUtc(c.date, '09:00', tz);
  if (kind === '2h') return start - 2 * 3600e3;
  if (kind === '1h') return start - 3600e3;
  return NaN;
}

/**
 * Can this member get reminders at all? 'ok' | 'off' (their own setting) | 'no_tg' (Telegram not
 * connected) | 'paused' (/stop, or the bot is blocked). m: { reminders, tg_chat_id, tg_dm }.
 */
export function memberState(m, { bot = true } = {}) {
  if (!memberReminders(m.reminders).on) return 'off';
  if (!bot || !m.tg_chat_id) return 'no_tg';
  if (!m.tg_dm) return 'paused';
  return 'ok';
}

/**
 * The reminders of a locked-in plan, in time order:
 *   [{ kind, at, skip: null | 'before_lockin' | 'after_start', to: [memberId…] }]
 * to: the members it goes to (the plan's "who", and memberState 'ok'). Two presets on the same
 * minute become one (the first in KINDS order). skip: never sent: 'passed' (the moment had passed
 * when the plan was locked in, or when its reminders were last changed) or 'after_start'.
 * plan: { creatorId, confirmed: {date, start}, confirmedAt, body, optedOut: [memberId…] ("Ei muistutusta
 * minulle" on this plan) }; members: [{ id, reminders, tg_chat_id, tg_dm }]
 */
export function reminderSchedule(plan, members, tz, { bot = true } = {}) {
  const c = plan.confirmed;
  if (!c?.date || !c.start) return [];
  const { at, who } = planReminders(plan.body);
  const start = zonedToUtc(c.date, c.start, tz);
  const since = Math.max(plan.confirmedAt || 0, plan.body?.reminders?.changedAt || 0); // never send late
  const included = members.filter((m) => who === 'both' || (who === 'creator') === (m.id === plan.creatorId));
  const optedOut = plan.optedOut || [];
  const to = included.filter((m) => memberState(m, { bot }) === 'ok' && !optedOut.includes(m.id)).map((m) => m.id);
  const seen = new Set();
  const out = [];
  for (const kind of KINDS.filter((k) => at.includes(k))) {
    const t = reminderMoment(kind, c, tz);
    const minute = Math.floor(t / 60e3);
    if (seen.has(minute)) continue;
    seen.add(minute);
    const skip = t >= start ? 'after_start' : t < since ? 'passed' : null;
    out.push({ kind, at: t, skip, to });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** What to do with a scheduled reminder right now: 'send' (due), 'missed' (later than the grace), or null (not yet / skipped). */
export function dueAction(item, now) {
  if (item.skip || now < item.at) return null;
  return now - item.at <= LATE_GRACE_MS ? 'send' : 'missed';
}

/**
 * One member's reminders for one plan (whoever they are: today the answering member's card):
 *   { state, upcoming: [ms…], canToggle }
 * state: 'ok' | 'not_included' (the plan's "who" leaves them out) | 'off' | 'no_tg' | 'paused' |
 *        'opted_out' ("Muistuta minua" off for this plan). upcoming: their reminders still ahead (state 'ok').
 * canToggle: show the per-plan "Muistuta minua" switch: included, could get reminders at all, and
 * would have some still ahead with it on (so it also stays while they've switched it off).
 */
export function memberReminderInfo(plan, members, memberId, tz, { bot = true, now = Date.now() } = {}) {
  const m = members.find((x) => x.id === memberId);
  const { who } = planReminders(plan.body);
  const included = who === 'both' || (who === 'creator') === (memberId === plan.creatorId);
  const general = m ? memberState(m, { bot }) : 'no_tg';
  const optedOut = (plan.optedOut || []).includes(memberId);
  const state = !included ? 'not_included' : general !== 'ok' ? general : optedOut ? 'opted_out' : 'ok';
  // as if the switch were on: their reminders still ahead
  const ifOn = included && general === 'ok'
    ? reminderSchedule({ ...plan, optedOut: (plan.optedOut || []).filter((x) => x !== memberId) }, members, tz, { bot })
      .filter((it) => !it.skip && it.at > now && it.to.includes(memberId)).map((it) => it.at)
    : [];
  return { state, upcoming: state === 'ok' ? ifOn : [], canToggle: ifOn.length > 0 };
}
