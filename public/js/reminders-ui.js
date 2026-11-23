// Reminder controls shared by ⚙ Asetukset, the builder's Lisäasetukset and the plan view's "Muuta":
//   timingChips(t, at, onChange)          up to 2 presets ("Edellisenä iltana klo 18", …)
//   whoSeg(t, who, partnerName, onChange)  Molemmat / Vain minä / Vain {name}
import { h } from './ui.js';
import { KINDS, MAX_AT } from './shared/reminders.js';

export function timingChips(t, at, onChange) {
  let cur = KINDS.filter((k) => at.includes(k));
  const btns = KINDS.map((k) => h('button', {
    type: 'button', class: 'chip pick-chip', 'data-k': k,
    onclick: () => {
      if (cur.includes(k)) cur = cur.filter((x) => x !== k);
      else if (cur.length < MAX_AT) cur = KINDS.filter((x) => x === k || cur.includes(x));
      else return;
      paint(); onChange([...cur]);
    },
  }, t('rem.' + k)));
  // at the limit the others are disabled (not silently swapped)
  const paint = () => btns.forEach((b) => {
    const on = cur.includes(b.dataset.k);
    b.setAttribute('aria-pressed', String(on));
    b.disabled = !on && cur.length >= MAX_AT;
  });
  paint();
  return h('div', { class: 'chips', role: 'group', 'aria-label': t('rem.timing') }, btns);
}

export function whoSeg(t, who, partnerName, onChange) {
  const opts = [['both', t('rem.whoBoth')], ['creator', t('rem.whoMe')], ['answerer', t('rem.whoPartner', { name: partnerName || '' })]];
  const btns = opts.map(([v, label]) => h('button', {
    type: 'button', class: 'seg-btn', 'aria-pressed': String(who === v), 'data-v': v,
    onclick: () => { btns.forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === v))); onChange(v); },
  }, label));
  return h('div', { class: 'seg', role: 'group', 'aria-label': t('rem.who') }, btns);
}
