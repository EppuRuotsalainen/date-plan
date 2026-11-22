// "Lisää kalenteriin" per device. The .ics comes from the Worker (/ics/<token>.ics, inline), so:
//   iPhone/iPad (and Mac Safari): open the .ics URL → the native "Add to Calendar" prompt
//   Android: Google Calendar template link; secondary "Lataa .ics-tiedosto"
//   other (desktop): a small menu: "Apple / Outlook (.ics)" or "Google-kalenteri"
// Inside the Mini App every link goes through Telegram.WebApp.openLink (system browser).
import { h, icon, dialog } from './ui.js';
import { app } from './state.js';
import { slotRange } from './shared/fmt.js';

export function calendarPlatform() {
  const tp = app.tg?.platform;
  if (tp === 'ios') return 'apple';
  if (tp === 'android' || tp === 'android_x') return 'android';
  if (tp) return 'other'; // Telegram Desktop / macOS / web: the browser that opens may not be Safari
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) return 'apple';
  if (/Android/.test(ua)) return 'android';
  if (/Macintosh/.test(ua) && /Safari\//.test(ua) && !/Chrome|Chromium|CriOS|FxiOS|Edg|Firefox|OPR/.test(ua)) return 'apple';
  return 'other';
}

function openUrl(url, { newTab = false } = {}) {
  if (app.tg?.openLink) return app.tg.openLink(url); // Mini App: system browser, not the in-app view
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
  if (platform === 'apple') return [primary(() => openUrl(icsUrl))];
  if (platform === 'android') {
    return [
      primary(() => openUrl(google(), { newTab: true })),
      app.tg
        ? h('button', { type: 'button', class: 'btn small ghost', onclick: () => openUrl(icsUrl) }, t('d.downloadIcs'))
        : h('a', { class: 'btn small ghost', href: icsUrl, download: '' }, t('d.downloadIcs')),
    ];
  }
  return [primary(async () => {
    const choice = await dialog({ title: t('d.addToCal'), buttons: [
      { label: t('d.calIcs'), value: 'ics', cls: 'ghost' },
      { label: t('d.calGoogle'), value: 'google', cls: 'ghost' },
      { label: t('common.close'), value: 'close' },
    ] });
    if (choice === 'ics') openUrl(icsUrl);
    if (choice === 'google') openUrl(google(), { newTab: true });
  })];
}
