// "Lisää kalenteriin" per device. The .ics comes from the Worker (/ics/<token>.ics, inline), so:
//   iPhone/iPad (and Mac Safari): open the .ics URL → the native "Add to Calendar" prompt
//   Android: Google Calendar template link; secondary "Lataa .ics-tiedosto"
//   other (desktop): a small menu: "Apple / Outlook (.ics)" or "Google-kalenteri"
// Inside the Mini App every link goes through Telegram.WebApp.openLink (system browser).
import { h, icon, dialog } from './ui.js';
import { app } from './state.js';
import { slotRange } from './shared/fmt.js';

export function calendarPlatform() {
  const tp = app.tg?.platform || app.tgPlatform; // the launch data has it before Telegram's script
  if (tp === 'ios') return 'apple';
  if (tp === 'android' || tp === 'android_x') return 'android';
  if (tp) return 'other'; // Telegram Desktop / macOS / web: the browser that opens may not be Safari
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'apple';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|Firefox|OPR/.test(ua)) return 'apple';
  return 'other';
}

/**
 * The static calendar landing page for an .ics link: /cal#t=<token>&l=…. Given to apps that hand
 * the link on (Telegram): the browser then opens the .ics itself and iOS shows the single-event
 * preview, not "Add Subscription Calendar".
 */
export function calPage(icsUrl, lang) {
  const u = new URL(icsUrl, location.href);
  const m = /^\/ics\/(i1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22})\.ics$/.exec(u.pathname);
  if (!m) return icsUrl;
  const bot = app.inTelegram && app.botUsername ? `&b=${app.botUsername}` : ''; // "Avaa NEIPAlle?" → back to the bot
  return `${u.origin}/cal#t=${m[1]}&l=${lang === 'en' ? 'en' : 'fi'}${bot}`;
}

function openUrl(url, { newTab = false, lang = 'fi' } = {}) {
  // Mini App: system browser, not the in-app view; a calendar file goes via the landing page
  if (app.tg?.openLink) return app.tg.openLink(calPage(url, lang));
  if (newTab) return window.open(url, '_blank', 'noopener');
  location.href = url; // .ics is served inline: Safari shows the add-event prompt, the page stays
}

const utc = (ms) => new Date(ms).toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Google Calendar "create event" link: title, UTC dates, location, details (incl. the plan's link). */
export function googleCalendarUrl({ title, confirmed: c, tz, details }) {
  const { start, end } = slotRange(c, tz);
  const p = new URLSearchParams({ action: 'TEMPLATE', text: title, dates: `${utc(start)}/${utc(end)}` });
  if (c.place) p.set('location', c.place);
  if (details) p.set('details', details);
  return `https://calendar.google.com/calendar/render?${p}`;
}

/**
 * Buttons for a locked card. details: the event description (members: activity, notes, link;
 * public card: activity and link only).
 */
export function calendarButtons(t, { icsUrl, title, confirmed, tz, details }) {
  if (!icsUrl) return [];
  const platform = calendarPlatform();
  const google = () => googleCalendarUrl({ title, confirmed, tz, details });
  const primary = (onclick) => h('button', { type: 'button', class: 'btn primary', onclick }, icon('calendar'), t('d.addToCal'));
  const lang = t.lang;
  if (platform === 'apple') return [primary(() => openUrl(icsUrl, { lang }))];
  if (platform === 'android') {
    return [
      primary(() => openUrl(google(), { newTab: true })),
      app.inTelegram
        ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => openUrl(icsUrl, { lang }) }, t('d.downloadIcs'))
        : h('a', { class: 'btn small ghost', href: icsUrl, download: '' }, t('d.downloadIcs')),
    ];
  }
  return [primary(async () => {
    const choice = await dialog({ title: t('d.addToCal'), buttons: [
      { label: t('d.calIcs'), value: 'ics', cls: 'ghost' },
      { label: t('d.calGoogle'), value: 'google', cls: 'ghost' },
      { label: t('common.close'), value: 'close' },
    ] });
    if (choice === 'ics') openUrl(icsUrl, { lang });
    if (choice === 'google') openUrl(google(), { newTab: true });
  })];
}
