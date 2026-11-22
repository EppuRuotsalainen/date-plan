// Locale-aware date/time helpers shared by the browser and the Worker.
// Plan dates are plain 'YYYY-MM-DD' strings and times 'HH:MM' in the pair's timezone,
// so we format them as UTC instants to avoid any accidental timezone shift.

export const LOCALES = { fi: 'fi-FI', en: 'en-GB' };
const cache = new Map();

function dtf(locale, opts) {
  const key = locale + JSON.stringify(opts);
  let f = cache.get(key);
  if (!f) { f = new Intl.DateTimeFormat(locale, opts); cache.set(key, f); }
  return f;
}
const loc = (lang) => LOCALES[lang] || LOCALES.fi;

export function parseDate(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(typeof s === 'string' ? s : '');
  if (!m) return null;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3] ? d : null;
}
export const isoDate = (d) => d.toISOString().slice(0, 10);
export function addDays(s, n) {
  const d = parseDate(s);
  d.setUTCDate(d.getUTCDate() + n);
  return isoDate(d);
}
/** Monday-based weekday index: 0 = Monday … 6 = Sunday */
export const weekdayIndex = (s) => (parseDate(s).getUTCDay() + 6) % 7;
export const mondayOf = (s) => addDays(s, -weekdayIndex(s));

/** "pe 28.11." / "Fri 28 Nov" */
export function fmtDay(lang, s) {
  const d = parseDate(s);
  if (!d) return s || '';
  return lang === 'en'
    ? dtf('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' }).format(d)
    : dtf('fi-FI', { weekday: 'short', day: 'numeric', month: 'numeric', timeZone: 'UTC' }).format(d);
}
/** "perjantai 28. marraskuuta" / "Friday 28 November" */
export function fmtDayLong(lang, s) {
  const d = parseDate(s);
  if (!d) return s || '';
  return dtf(loc(lang), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }).format(d);
}
export function fmtWeekdayShort(lang, s) {
  return dtf(loc(lang), { weekday: 'short', timeZone: 'UTC' }).format(parseDate(s));
}
export function fmtMonth(lang, s) {
  return dtf(loc(lang), { month: 'long', timeZone: 'UTC' }).format(parseDate(s));
}
/** "18.00" / "18:00" (24-hour) */
export function fmtTime(lang, hhmm) {
  const m = /^(\d{2}):(\d{2})$/.exec(hhmm || '');
  if (!m) return hhmm || '';
  const d = new Date(Date.UTC(2000, 0, 1, +m[1], +m[2]));
  return dtf(loc(lang), { hour: lang === 'en' ? '2-digit' : 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone: 'UTC' }).format(d);
}
/** Slot label via i18n templates: "pe 28.11. klo 18.00–22.00" */
export function fmtSlot(t, lang, slot, { long = false } = {}) {
  const date = long ? fmtDayLong(lang, slot.date) : fmtDay(lang, slot.date);
  if (!slot.start) return date;
  if (slot.end) return t('fmt.slotRange', { date, start: fmtTime(lang, slot.start), end: fmtTime(lang, slot.end) });
  return t('fmt.slot', { date, time: fmtTime(lang, slot.start) });
}

/** ISO week number (for "week 48" labels) */
export function isoWeek(s) {
  const d = parseDate(s);
  const day = (d.getUTCDay() + 6) % 7;
  d.setUTCDate(d.getUTCDate() - day + 3);
  const firstThu = new Date(Date.UTC(d.getUTCFullYear(), 0, 4));
  return 1 + Math.round(((d - firstThu) / 86400000 - 3 + ((firstThu.getUTCDay() + 6) % 7)) / 7);
}

/** Today's date ('YYYY-MM-DD') in the given IANA timezone */
export function todayIn(tz, now = Date.now()) {
  return dtf('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
}

function tzOffsetMs(ms, tz) {
  const parts = dtf('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(new Date(ms));
  const g = (type) => +parts.find((p) => p.type === type).value;
  return Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - ms;
}
/** Convert a wall-clock date+time in tz to a UTC epoch (ms). */
export function zonedToUtc(dateStr, hhmm, tz) {
  const [y, mo, d] = dateStr.split('-').map(Number);
  const [h, mi] = (hhmm || '00:00').split(':').map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off1 = tzOffsetMs(guess, tz);
  let ts = guess - off1;
  const off2 = tzOffsetMs(ts, tz);
  if (off2 !== off1) ts = guess - off2;
  return ts;
}
/** Start/end epoch for a slot; default length 2 h; an end before the start rolls over midnight. */
export function slotRange(slot, tz) {
  const start = zonedToUtc(slot.date, slot.start || '18:00', tz);
  let end = slot.end ? zonedToUtc(slot.date, slot.end, tz) : start + 2 * 3600e3;
  if (end <= start) end += 24 * 3600e3;
  return { start, end };
}

/** A moment (ms) in the pair's time zone: "tänään klo 23.16" today, else "su 22.11. klo 23.16". */
export function fmtWhen(t, lang, ms, tz) {
  const date = todayIn(tz, ms);
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  if (date === todayIn(tz)) return t('common.todayAt', { time: fmtTime(lang, time) });
  return fmtSlot(t, lang, { date, start: time });
}
