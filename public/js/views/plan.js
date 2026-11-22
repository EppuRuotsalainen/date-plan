// Plan screen: answerer → answer form or date card; creator → live answers, lock-in, date card.
import { h, fill, icon, iconBtn, toast, confirmDialog, dialog, shareLink, downloadFile } from '../ui.js';
import { api, errorText } from '../api.js';
import { app, tFor, go, onCleanup } from '../state.js';
import { fmtSlot } from '../shared/fmt.js';
import { questionLabel, answerableQuestions } from '../shared/plan.js';
import { buildIcs } from '../shared/ics.js';
import { renderAnswer, autoGrow, shortUrl } from './answer.js';

const POLL_MS = 20000;
const RANK = { yes: 0, maybe: 1, undefined: 2, no: 3 };

export async function renderPlan(root, data) {
  const { plan, role } = data;
  if (role === 'answerer') {
    const tp = await tFor(plan.lang); // her view follows the plan language
    if (plan.state === 'open') {
      const v = renderAnswer({
        t: tp, plan, creatorName: data.creatorName, tz: app.tz,
        answers: data.myResponse.answers, status: data.myResponse.status,
        onSave: (answers) => api('PUT', `/api/plans/${plan.id}/response`, { answers }),
        onSend: (answers) => api('POST', `/api/plans/${plan.id}/send`, { answers }),
      });
      root.replaceChildren(v.el);
      onCleanup(v.dispose);
      return;
    }
    root.replaceChildren(h('main', { class: 'page' },
      topBar(tp, plan.title, false),
      dateCard({ t: tp, plan, partnerName: data.creatorName, actions: cardActions(tp, plan, data.creatorName, false) })));
    return;
  }
  return creatorView(root, data, await tFor(app.lang));
}

function topBar(t, title, showBack = true, extra = null) {
  return h('header', { class: 'topbar' },
    showBack && (app.scope === '*' || app.tg)
      ? iconBtn('back', t('common.back'), () => go({}))
      : h('span', { class: 'topbar-spacer' }),
    h('span', { class: 'topbar-title' }, title),
    extra || h('span', { class: 'topbar-spacer' }));
}

// ---------------- date card ----------------

export function dateCard({ t, plan, partnerName, actions }) {
  const c = plan.confirmed;
  const cancelled = plan.state === 'cancelled';
  const lang = t.lang;
  return h('section', { class: 'datecard' + (cancelled ? ' is-cancelled' : '') },
    h('div', { class: 'dc-heart', 'aria-hidden': 'true' }, icon('heart')),
    h('p', { class: 'dc-eyebrow' }, cancelled ? t('d.cancelledTitle') : t('d.title')),
    h('h1', { class: 'dc-what' }, c.activity || plan.title),
    h('p', { class: 'dc-when' }, icon('calendar'), fmtSlot(t, lang, c, { long: true })),
    c.place && h('p', { class: 'dc-line' }, icon('pin'), c.place),
    c.link && h('p', { class: 'dc-line' }, icon('link'), h('a', { href: c.link, target: '_blank', rel: 'noopener noreferrer' }, shortUrl(c.link))),
    [c.note, c.slotNote, c.activityNote].filter(Boolean).map((n) => h('p', { class: 'dc-note' }, n)),
    partnerName && h('p', { class: 'dc-with' }, t('d.with', { name: partnerName })),
    actions && h('div', { class: 'dc-actions' }, actions));
}

function cardActions(t, plan, partnerName, isCreator, extra = []) {
  if (plan.state !== 'confirmed') return extra.length ? extra : null;
  return [
    h('button', { type: 'button', class: 'btn primary', onclick: () => addToCalendar(t, plan, partnerName) }, icon('calendar'), t('d.addToCal')),
    isCreator && h('button', { type: 'button', class: 'btn', onclick: () => shareConfirmed(t, plan) }, icon('share'), t('d.share')),
    ...extra,
  ];
}

async function addToCalendar(t, plan, partnerName) {
  const ics = buildIcs({ t, planId: plan.id, confirmed: plan.confirmed, seq: plan.confirmSeq, tz: app.tz, partnerName });
  if (app.tg) {
    // Mini App webviews can't download blobs reliably: the bot sends the .ics into the chat instead.
    try { await api('POST', `/api/plans/${plan.id}/ics-to-chat`, {}); toast(t('a.calSent')); } catch (e) { toast(errorText(t, e)); }
    return;
  }
  downloadFile('treffit.ics', ics, 'text/calendar;charset=utf-8');
}

async function shareConfirmed(t, plan) {
  try {
    const { shareUrl } = await api('GET', `/api/plans/${plan.id}/share`);
    await shareLink(t, { title: plan.title, text: t('d.shareText', { when: fmtSlot(t, t.lang, plan.confirmed) }), url: shareUrl });
  } catch (e) { toast(errorText(t, e)); }
}

// ---------------- creator ----------------

function creatorView(root, initial, t) {
  let data = initial;
  let rescheduling = false;
  const lock = { timeId: null, activity: null, note: '' };
  const lang = t.lang;
  const partner = app.partner?.name || '';

  const main = h('main', { class: 'page creator' });
  root.replaceChildren(main);

  async function refresh(force = false) {
    if (!force && document.visibilityState !== 'visible') return;
    try {
      const d = await api('GET', `/api/plans/${data.plan.id}`);
      if (JSON.stringify(d) === JSON.stringify(data)) return;
      data = d;
      if (!force && main.querySelector('.lockin')?.contains(document.activeElement)) return; // don't disturb typing
      render();
    } catch (e) {
      if (e.status === 404) go({});
    }
  }
  const timer = setInterval(refresh, POLL_MS);
  const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
  document.addEventListener('visibilitychange', onVis);
  addEventListener('focus', onVis);
  onCleanup(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); removeEventListener('focus', onVis); });

  function render() {
    const { plan } = data;
    const resp = data.responses?.[0];
    const status = data.status;
    const more = iconBtn('more', t('common.more'), () => moreMenu(plan));
    const children = [topBar(t, '', true, more)];

    children.push(h('div', { class: 'plan-head' },
      h('span', { class: `pill pill-${status}` }, t('status.' + status)),
      h('h1', { class: 'plan-title' }, plan.title)));

    if (plan.state === 'confirmed' || plan.state === 'cancelled') {
      children.push(dateCard({
        t, plan, partnerName: partner,
        actions: cardActions(t, plan, partner, true, [
          h('button', { type: 'button', class: 'btn', onclick: () => { rescheduling = true; render(); main.querySelector('.lockin')?.scrollIntoView({ block: 'start' }); } }, icon('edit'), t('c.reschedule')),
          plan.state === 'confirmed' && h('button', { type: 'button', class: 'btn ghost danger-text', onclick: () => cancelDate(plan) }, t('c.cancelDate')),
        ]),
      }));
    } else {
      children.push(h('div', { class: 'row-actions' },
        h('button', { type: 'button', class: 'btn', onclick: () => sharePlan(plan) }, icon('share'), t('c.shareAgain')),
        h('button', { type: 'button', class: 'btn ghost', onclick: () => go({ p: plan.id, v: 'edit' }) }, icon('edit'), t('common.edit'))));
    }

    children.push(answersSection(plan, resp, status));
    const sent = resp && (resp.status === 'final' || resp.status === 'updated');
    if (plan.state === 'open' || rescheduling) children.push(lockinSection(plan, resp, sent || plan.state !== 'open'));

    fill(main, children);
    main.querySelectorAll('textarea').forEach(autoGrow);
  }

  function answersSection(plan, resp, status) {
    const answers = resp?.answers || {};
    const statusText = {
      waiting: t('c.noAnswerYet'), in_progress: t('c.answering', { name: partner }),
      final: t('c.sentAt', { name: partner }), updated: t('c.updatedAt', { name: partner }),
    }[status];
    return h('section', { class: 'card answers' },
      h('div', { class: 'card-head' },
        h('h2', {}, t('c.answers')),
        h('span', { class: 'live' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), t('c.live'))),
      statusText && h('p', { class: 'muted' }, statusText),
      answerableQuestions(plan.body).map((q) => {
        const a = answers[q.id] || {};
        const label = h('h3', { class: 'ans-q' }, questionLabel(t, q));
        if (q.kind === 'time') {
          const slots = [...q.options].sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
          return h('div', { class: 'ans-block' }, label,
            h('ul', { class: 'ans-list' }, slots.map((s) => {
              const v = a.slots?.[s.id];
              return h('li', { class: 'ans-item', 'data-state': v || '' },
                answerChip(t, v), h('span', {}, fmtSlot(t, lang, s)));
            })),
            a.other && h('p', { class: 'ans-other' }, '💬 ', a.other));
        }
        return h('div', { class: 'ans-block' }, label,
          h('ul', { class: 'ans-list' }, q.options.map((o) => {
            const on = (a.sel || []).includes(o.id);
            return h('li', { class: 'ans-item' + (on ? ' on' : ''), 'data-state': on ? 'yes' : '' },
              h('span', { class: 'ans-chip', 'aria-hidden': 'true' }, on ? icon('check') : ''), h('span', { class: on ? 'strong' : 'muted' }, o.label),
              h('span', { class: 'sr-only' }, on ? ` (${t('a.yes')})` : ''));
          })),
          a.other && h('p', { class: 'ans-other' }, '💬 ', a.other));
      }));
  }

  function lockinSection(plan, resp, enabled) {
    const body = plan.body;
    const answers = resp?.answers || {};
    const tq = body.questions.find((q) => q.kind === 'time' && q.options.length);
    const aq = body.questions.find((q) => q.role === 'activity');
    const sec = h('section', { class: 'card lockin', 'aria-labelledby': 'lockin-h' }, h('h2', { id: 'lockin-h' }, t('c.lockin')));
    if (!enabled) { sec.append(h('p', { class: 'muted' }, t('c.lockinWait', { name: partner }))); return sec; }
    if (!tq) { sec.append(h('p', { class: 'muted' }, t('c.noTimes'))); return sec; }

    const ta = answers[tq.id]?.slots || {};
    const slots = [...tq.options].sort((x, y) => (RANK[ta[x.id]] - RANK[ta[y.id]]) || (x.date + x.start).localeCompare(y.date + y.start));
    const c = plan.confirmed;
    if (!lock.timeId) lock.timeId = c?.timeId || (ta[slots[0].id] !== 'no' ? slots[0].id : null);

    const sel = aq ? answers[aq.id]?.sel || [] : [];
    const other = aq ? answers[aq.id]?.other : '';
    if (lock.activity == null) {
      lock.activity = c ? (c.activityId ? 'o:' + c.activityId : c.activityOther ? 'other' : 'none')
        : sel[0] ? 'o:' + sel[0] : other ? 'other' : aq?.options.length ? 'o:' + aq.options[0].id : 'none';
    }
    if (!lock.note && c?.note) lock.note = c.note;

    sec.append(h('fieldset', { class: 'pick' },
      h('legend', {}, t('c.pickTime')),
      slots.map((s) => radioCard('lock-time', s.id, lock.timeId === s.id, () => { lock.timeId = s.id; },
        h('span', { class: 'pick-main' }, fmtSlot(t, lang, s)), answerChip(t, ta[s.id])))));

    if (aq && (aq.options.length || other)) {
      const opts = [...aq.options].sort((x, y) => (sel.includes(y.id) - sel.includes(x.id)));
      sec.append(h('fieldset', { class: 'pick' },
        h('legend', {}, t('c.pickActivity')),
        opts.map((o) => radioCard('lock-act', 'o:' + o.id, lock.activity === 'o:' + o.id, () => { lock.activity = 'o:' + o.id; },
          h('span', { class: 'pick-main' }, o.label), sel.includes(o.id) ? answerChip(t, 'yes') : null)),
        other && radioCard('lock-act', 'other', lock.activity === 'other', () => { lock.activity = 'other'; },
          h('span', { class: 'pick-main' }, t('c.ownIdea', { text: other })), answerChip(t, 'yes')),
        radioCard('lock-act', 'none', lock.activity === 'none', () => { lock.activity = 'none'; },
          h('span', { class: 'pick-main muted' }, t('c.noActivity')))));
    }

    sec.append(h('div', { class: 'field' },
      h('label', { for: 'lock-note' }, t('c.note'), h('span', { class: 'opt-hint' }, ' · ', t('common.optional'))),
      h('textarea', { id: 'lock-note', class: 'input', rows: 1, maxlength: 300, placeholder: t('c.notePh'), value: lock.note, oninput: (e) => { lock.note = e.target.value; autoGrow(e.target); } })));

    const btn = h('button', { type: 'button', class: 'btn primary big', onclick: () => doConfirm(plan, btn) },
      icon('heart'), rescheduling ? t('c.saveNew') : t('c.confirm'));
    sec.append(h('div', { class: 'lockin-actions' },
      rescheduling && h('button', { type: 'button', class: 'btn ghost', onclick: () => { rescheduling = false; render(); } }, t('common.cancel')),
      btn));
    return sec;
  }

  async function doConfirm(plan, btn) {
    if (!lock.timeId) { toast(t('c.pickTimeFirst')); return; }
    btn.disabled = true;
    try {
      const body = { timeId: lock.timeId, note: lock.note };
      if (lock.activity?.startsWith('o:')) body.activityId = lock.activity.slice(2);
      else if (lock.activity === 'other') body.activityOther = true;
      const r = await api('POST', `/api/plans/${plan.id}/confirm`, body);
      rescheduling = false;
      data = { ...data, plan: r.plan, status: 'confirmed' };
      render();
      scrollTo(0, 0);
      toast(t('c.confirmed'));
    } catch (e) {
      toast(errorText(t, e));
      btn.disabled = false;
    }
  }

  async function cancelDate(plan) {
    if (!(await confirmDialog(t, { title: t('c.cancelConfirm'), ok: t('c.cancelDate'), danger: true }))) return;
    try {
      const r = await api('POST', `/api/plans/${plan.id}/cancel`, {});
      data = { ...data, plan: r.plan, status: 'cancelled' };
      render();
      toast(t('c.cancelled'));
    } catch (e) { toast(errorText(t, e)); }
  }

  async function sharePlan(plan) {
    try {
      const { shareUrl } = await api('GET', `/api/plans/${plan.id}/share`);
      await shareLink(t, { title: plan.title, text: t('b.shareText', { title: plan.title }), url: shareUrl });
    } catch (e) { toast(errorText(t, e)); }
  }

  async function moreMenu(plan) {
    const choice = await dialog({
      title: plan.title,
      buttons: [
        plan.state === 'open' && { label: t('c.edit'), value: 'edit', cls: 'ghost' },
        { label: t('common.duplicate'), value: 'dup', cls: 'ghost' },
        { label: t('common.delete'), value: 'del', cls: 'ghost danger-text' },
        { label: t('common.close'), value: 'close', cls: '' },
      ].filter(Boolean),
    });
    if (choice === 'edit') go({ p: plan.id, v: 'edit' });
    if (choice === 'dup') go({ p: 'new', from: plan.id });
    if (choice === 'del' && await confirmDialog(t, { title: t('ov.deleteConfirm', { title: plan.title }), ok: t('common.delete'), danger: true })) {
      try { await api('DELETE', `/api/plans/${plan.id}`); toast(t('ov.deleted')); go({}); } catch (e) { toast(errorText(t, e)); }
    }
  }

  render();
}

function answerChip(t, v) {
  const ic = { yes: 'check', maybe: 'maybe', no: 'x' }[v];
  return h('span', { class: 'ans-chip chip-' + (v || 'none') }, ic ? icon(ic) : '–', h('span', { class: 'sr-only' }, v ? t('a.' + v) : ''));
}

function radioCard(name, value, checked, onchange, ...content) {
  const id = `${name}-${value}`.replace(/[^\w-]/g, '_');
  return h('label', { class: 'radio-card', for: id },
    h('input', { type: 'radio', id, name, value, checked, onchange }),
    h('span', { class: 'radio-dot', 'aria-hidden': 'true' }),
    content);
}
