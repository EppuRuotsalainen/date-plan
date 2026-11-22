// Public read-only "Sovittu!" card (#c=<card token>). No member identity, no stored tokens:
// the token goes only into the X-Card-Token header of one GET, and the page shows just the card.
import { h, brandIcon } from '../ui.js';
import { tFor, detectLang } from '../state.js';
import { calendarButtons } from '../calendar.js';
import { dateCard } from './plan.js';

export async function renderPublicCard(root, token) {
  let res;
  try {
    res = await fetch('/api/card', { headers: { 'x-card-token': token }, credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer' });
  } catch { res = null; }
  const data = res?.ok ? await res.json().catch(() => null) : null;
  const card = data?.card;
  const t = await tFor(card?.lang || detectLang());
  document.title = t('app.title');
  if (!card) {
    root.replaceChildren(h('main', { class: 'page center' },
      brandIcon('screen-icon', 88),
      h('h1', {}, t(res?.status === 429 ? 'err.rate_limited' : 'pub.invalidTitle')),
      h('p', { class: 'muted' }, t('pub.invalidBody'))));
    return;
  }
  document.documentElement.lang = card.lang;
  const plan = { title: card.title, state: card.state, confirmed: { date: card.date, start: card.start, end: card.end, place: card.place, link: card.link, activity: card.activity || '' } };
  // public calendar copy: activity and link only (no notes, no names)
  const details = [card.activity ? t('tg.activity', { activity: card.activity }) : '', card.link].filter(Boolean).join('\n');
  const actions = card.state === 'confirmed' && calendarButtons(t, { icsUrl: card.icsUrl, title: card.title, confirmed: plan.confirmed, tz: card.tz, details });
  root.replaceChildren(h('main', { class: 'page public-card' },
    h('p', { class: 'eyebrow brand' }, brandIcon(), t('app.title')),
    dateCard({ t, plan, actions, activityLine: true })));
}
