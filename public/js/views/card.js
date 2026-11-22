// Public read-only "Sovittu!" card (#c=<card token>). No member identity, no stored tokens:
// the token goes only into the X-Card-Token header of one GET, and the page shows just the card.
import { h, icon, brandIcon, downloadFile } from '../ui.js';
import { tFor, detectLang } from '../state.js';
import { buildIcs, icsFileName } from '../shared/ics.js';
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
  const actions = card.state === 'confirmed' && [
    h('button', { type: 'button', class: 'btn primary', onclick: () => {
      const ics = buildIcs({ t, planId: card.id, title: card.title, confirmed: plan.confirmed, seq: card.seq, tz: card.tz });
      downloadFile(icsFileName(t, card.title), ics, 'text/calendar;charset=utf-8');
    } }, icon('calendar'), t('d.addToCal')),
  ];
  root.replaceChildren(h('main', { class: 'page public-card' },
    h('p', { class: 'eyebrow brand' }, brandIcon(), t('app.title')),
    dateCard({ t, plan, actions, activityLine: true })));
}
