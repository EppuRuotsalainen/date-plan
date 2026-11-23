// RFC 5545 calendar file for a confirmed date. Shared by the browser (download)
// and the Worker (Telegram document in v1.5). Never includes member links/tokens.
import { slotRange } from './fmt.js';
import { richPlain } from './richtext.js';

const enc = new TextEncoder();
const esc = (s) => String(s ?? '')
  .replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const stamp = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

function fold(line) {
  if (enc.encode(line).length <= 75) return line;
  let out = '', cur = '', bytes = 0, limit = 75;
  for (const ch of line) {
    const b = enc.encode(ch).length;
    if (bytes + b > limit) { out += cur + '\r\n '; cur = ''; bytes = 0; limit = 74; }
    cur += ch; bytes += b;
  }
  return out + cur;
}

/**
 * @param {object} o
 * @param {Function} o.t        translator in the reader's language
 * @param {string}   o.planId
 * @param {string}   o.title      plan title (the event's title)
 * @param {object}   o.confirmed  snapshot from the API
 * @param {number}   o.seq
 * @param {string}   o.tz
 * @param {string}   [o.partnerName]
 * @param {boolean}  [o.cancelled]
 */
export function buildIcs({ t, planId, title, confirmed: c, seq, tz, partnerName, cancelled = false, now = Date.now() }) {
  const { start, end } = slotRange(c, tz);
  const summary = title || t('ics.file');
  const desc = [
    c.activity ? t('tg.activity', { activity: c.activity }) : '',
    partnerName ? t('ics.with', { name: partnerName }) : '',
    ...[c.note, c.slotNote, c.activityNote].map(richPlain), c.link, // formatting → plain text, links "text (url)"
  ].filter(Boolean).join('\n');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//dates//date-plan//EN', 'CALSCALE:GREGORIAN',
    `METHOD:${cancelled ? 'CANCEL' : 'PUBLISH'}`,
    'BEGIN:VEVENT',
    `UID:${planId}@dates`,
    `SEQUENCE:${seq | 0}`,
    `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(start)}`,
    `DTEND:${stamp(end)}`,
    `SUMMARY:${esc(summary)}`,
  ];
  if (cancelled) lines.push('STATUS:CANCELLED');
  if (desc) lines.push(`DESCRIPTION:${esc(desc)}`);
  if (c.place) lines.push(`LOCATION:${esc(c.place)}`);
  if (c.link) lines.push(`URL:${c.link}`);
  if (!cancelled) {
    for (const [trigger, key] of [['-P1D', 'ics.alarmDay'], ['-PT2H', 'ics.alarm']]) {
      lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${esc(t(key))}`, `TRIGGER:${trigger}`, 'END:VALARM');
    }
  }
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

/** File name from the plan title: "Leffaan perjantaina?" → "leffaan-perjantaina.ics". */
export function icsFileName(t, title) {
  const slug = String(title || '').toLowerCase()
    .replace(/[äå]/g, 'a').replace(/ö/g, 'o')
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40).replace(/-+$/, '');
  return `${slug || t('ics.file')}.ics`;
}
