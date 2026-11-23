// Plan screen: answerer → answer form or date card; creator → live answers, lock-in, date card.
import { h, fill, icon, iconBtn, toast, confirmDialog, dialog, shareLink } from '../ui.js';
import { api, errorText } from '../api.js';
import { app, tFor, go, onCleanup } from '../state.js';
import { fmtSlot, fmtWhen } from '../shared/fmt.js';
import { questionLabel, answerableQuestions, cleanBody, isInvite, chosenReply, normalizeLink, LIMITS, suggestedTimes, ownOptions, timeChoices, activityChoices, isPastSlot, nothingLockable, endBeforeStart, shiftedEnd } from '../shared/plan.js';
import { sendPlans } from '../send.js';
import { calendarButtons } from '../calendar.js';
import { richBlocks } from '../rich.js';
import { fmtShortcuts } from '../fmt-edit.js';
import { richPlain, rawCap } from '../shared/richtext.js';
import { renderAnswer, autoGrow, shortUrl } from './answer.js';
import { timingChips, whoSeg } from '../reminders-ui.js';
import { settings } from './overview.js';

const POLL_MS = 20000;
// lock-in order: her yes, her own suggestions, maybe, not answered, no
const rankOf = (s) => (s.suggested ? 1 : ({ yes: 0, maybe: 2, no: 4 }[s.answer] ?? 3));

export async function renderPlan(root, data) {
  const { plan, role } = data;
  if (role === 'answerer') {
    const tp = await tFor(plan.lang); // her view follows the plan language
    if (plan.state === 'open') {
      const v = renderAnswer({
        t: tp, plan, creatorName: data.creatorName, tz: app.tz, seenByCreatorAt: data.seenByCreatorAt,
        answers: data.myResponse.answers, status: data.myResponse.status,
        onSave: (answers) => api('PUT', `/api/plans/${plan.id}/response`, { answers }),
        onSend: (answers) => api('POST', `/api/plans/${plan.id}/send`, { answers }),
        onConfirmed: () => app.route(), // invite auto-confirmed by her Yes → reload into the "Sovittu!" card
        nav: navBack(tp),
        focus: app.startSection,
      });
      app.startSection = null;
      root.replaceChildren(v.el);
      onCleanup(v.dispose);
      return;
    }
    if (isEnded(plan)) { // "Ei käynyt" / "Vanhentunut": nothing to answer any more
      root.replaceChildren(h('main', { class: 'page' }, topBar(tp, '', true), planHead(tp, data.status, plan.title), endedCard(tp, plan)));
      return;
    }
    root.replaceChildren(h('main', { class: 'page' },
      topBar(tp, plan.title, true),
      dateCard({ t: tp, plan, partnerName: data.creatorName, actions: cardActions(tp, plan, data.creatorName, false, [], data.icsUrl) }),
      data.myReminders && myRemindersCard(tp, plan, data.myReminders)));
    return;
  }
  return creatorView(root, data, await tFor(app.lang));
}

/**
 * Way back: with full access (main link or Mini App) a back button to the overview; with a
 * plan-scoped link (it can't open the overview) a small "Avaa kaikki suunnitelmat" to the bot.
 */
export function navBack(t) {
  if (app.scope === '*' || app.inTelegram) return iconBtn('back', t('common.back'), () => go({}), 'nav-back'); // hidden in the Mini App (Telegram's BackButton)
  if (app.botUsername) return h('a', { class: 'all-plans-link', href: `https://t.me/${app.botUsername}`, target: '_blank', rel: 'noopener noreferrer' }, t('nav.allPlans'));
  return h('span', { class: 'topbar-spacer' });
}

function topBar(t, title, showBack = true, extra = null) {
  return h('header', { class: 'topbar' },
    showBack ? navBack(t) : h('span', { class: 'topbar-spacer' }),
    h('span', { class: 'topbar-title' }, title),
    extra || h('span', { class: 'topbar-spacer' }));
}

// ---------------- ended plans ----------------

/** Closed ("Ei käynyt", by me) or expired ("Vanhentunut", by the daily cron): no lock-in, no answering. */
const isEnded = (plan) => plan.state === 'closed' || plan.state === 'expired';
const planHead = (t, status, title) => h('div', { class: 'plan-head' },
  h('span', { class: `pill pill-${status}` }, t('status.' + status)), h('h1', { class: 'plan-title' }, title));
function endedCard(t, plan, actions = null) {
  return h('section', { class: 'card ended-card' },
    h('p', {}, t(plan.state === 'closed' ? 'd.closedLine' : 'd.expiredLine')),
    actions && h('div', { class: 'row-actions' }, actions));
}

// ---------------- date card ----------------

/**
 * The answering member's own reminders, in a "Muistutukset" card under the "Sovittu!" card:
 * "Muistutus: la 4.12. klo 9.00" (or why there are none), "Muistuta minua" for this plan (only
 * while there are reminders ahead) and ⚙ Asetukset. Member-neutral: the server describes them for
 * whoever is looking (memberReminderInfo).
 */
function myRemindersCard(t, plan, info) {
  const box = h('section', { class: 'card reminders my-reminders' });
  const id = 'remind-me-' + plan.id;
  const reason = { not_included: 'd.remindNotIncluded', off: 'd.remindOff', no_tg: 'd.remindNoTg', paused: 'd.remindPaused', opted_out: 'd.remindOptedOut' };
  const paint = (i) => {
    const line = i.state !== 'ok' ? t(reason[i.state])
      : i.upcoming.length ? t('d.remind', { n: i.upcoming.length, list: i.upcoming.map((ms) => fmtWhen(t, t.lang, ms, app.tz)).join(', ') })
        : t('d.remindNoneLeft');
    fill(box,
      h('div', { class: 'card-head' }, h('h2', {}, icon('bell'), t('r.title'))),
      h('p', { class: 'rem-line' }, line),
      i.canToggle && h('label', { class: 'switch', for: id },
        h('input', { type: 'checkbox', role: 'switch', id, checked: i.state === 'ok', onchange: async (e) => {
          const on = e.target.checked;
          e.target.disabled = true;
          try { paint((await api('PUT', `/api/plans/${plan.id}/remind-me`, { off: !on })).myReminders); } catch (err) {
            e.target.checked = !on; e.target.disabled = false; toast(errorText(t, err));
          }
        } }),
        h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', {}, t('d.remindMe'))),
      h('button', { type: 'button', class: 'link-btn', onclick: async () => {
        // ⚙ Asetukset over this page; afterwards only this card is refreshed (same page, same scroll)
        await settings(await tFor(app.lang));
        try { paint((await api('GET', `/api/plans/${plan.id}?poll=1`)).myReminders); } catch { /* keep the old line */ }
      } }, icon('gear'), t('set.title')));
  };
  paint(info);
  return box;
}

/** activityLine: plan title as the heading and the activity on its own line (public card). */
export function dateCard({ t, plan, partnerName, actions, activityLine = false }) {
  const c = plan.confirmed;
  const cancelled = plan.state === 'cancelled';
  const lang = t.lang;
  return h('section', { class: 'datecard' + (cancelled ? ' is-cancelled' : '') },
    foamSvg(),
    bubblesSvg(),
    h('div', { class: 'dc-body' },
      h('p', { class: 'dc-eyebrow' }, cancelled ? t('d.cancelledTitle') : t('d.title')),
      h('h1', { class: 'dc-what' }, activityLine ? plan.title : c.activity || plan.title),
      activityLine && c.activity && h('p', { class: 'dc-activity' }, c.activity),
      h('p', { class: 'dc-when' }, icon('calendar'), fmtSlot(t, lang, c, { long: true })),
      c.place && h('p', { class: 'dc-line' }, icon('pin'), c.place),
      c.link && h('p', { class: 'dc-line' }, icon('link'), h('a', { href: c.link, target: '_blank', rel: 'noopener noreferrer' }, shortUrl(c.link))),
      [c.note, c.slotNote, c.activityNote].filter(Boolean).map((n) => h('div', { class: 'dc-note rich' }, richBlocks(n))),
      partnerName && h('p', { class: 'dc-with' }, t('d.with', { name: partnerName })),
      actions && h('div', { class: 'dc-actions' }, actions)));
}

// Decorative SVGs for the date card: a wavy cream foam top and a few rising bubbles.
const SVG_NS = 'http://www.w3.org/2000/svg';
function svgEl(tag, attrs, ...kids) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.append(...kids);
  return el;
}
function foamSvg() {
  // Scalloped lower edge: alternating deep/shallow bumps, like a foam head on a glass.
  // A slightly darker cream band follows the edge 7px lower (as in icon.svg), so the foam
  // stays visible against the cream page in light mode.
  const scallops = (dy) => {
    let d = `M0 0H360V${24 + dy}`;
    for (let x = 360, i = 0; x > 0; x -= 30, i++) d += `Q${x - 15} ${(i % 2 ? 40 : 46) + dy} ${x - 30} ${26 + dy}`;
    return d + 'Z';
  };
  return svgEl('svg', { class: 'dc-foam', viewBox: '0 0 360 53', preserveAspectRatio: 'none', 'aria-hidden': 'true', focusable: 'false' },
    svgEl('path', { class: 'dc-foam-band', d: scallops(7) }),
    svgEl('path', { class: 'dc-foam-top', d: scallops(0) }));
}
function bubblesSvg() {
  const dots = [[120, 200, 6], [96, 160, 3.5], [132, 128, 4.5], [104, 92, 2.5], [138, 60, 3], [80, 208, 2.5], [60, 176, 4]];
  return svgEl('svg', { class: 'dc-bubbles', viewBox: '0 0 150 220', 'aria-hidden': 'true', focusable: 'false' },
    ...dots.map(([cx, cy, r]) => svgEl('circle', { cx, cy, r, fill: 'currentColor' })));
}

function cardActions(t, plan, partnerName, isCreator, extra = [], icsUrl = null) {
  if (plan.state !== 'confirmed') return extra.length ? extra : null;
  return [
    ...calendarButtons(t, { icsUrl, title: plan.title, confirmed: plan.confirmed, tz: app.tz, details: memberDetails(t, plan.confirmed, partnerName) }),
    isCreator && h('button', { type: 'button', class: 'btn', onclick: () => shareConfirmed(t, plan) }, icon('share'), t('d.share')),
    ...extra,
  ];
}

/** Event description for a member's calendar: same as their .ics (activity, with whom, notes, link). */
const memberDetails = (t, c, partnerName) => [
  c.activity ? t('tg.activity', { activity: c.activity }) : '',
  partnerName ? t('ics.with', { name: partnerName }) : '',
  ...[c.note, c.slotNote, c.activityNote].map(richPlain), c.link,
].filter(Boolean).join('\n');

/** Locked card "Jaa": the public read-only card link (no member identity). rotate = revoke + new. */
async function shareConfirmed(t, plan, { rotate = false } = {}) {
  try {
    const { url } = await api('POST', `/api/plans/${plan.id}/card-link`, { rotate });
    if (rotate) toast(t('c.newCardLinkDone'));
    await shareLink(t, { title: t('app.title'), text: t('d.shareText', { title: plan.title, when: fmtSlot(t, t.lang, plan.confirmed) }), url });
  } catch (e) { toast(errorText(t, e)); }
}

// ---------------- creator ----------------

function creatorView(root, initial, t) {
  let data = initial;
  let rescheduling = false;
  // Lock-in form: only what the user explicitly picked is remembered (`pick`); everything else is
  // recomputed from the live data on every render. Opening "Vaihda aikaa" clears `pick`, so a
  // reschedule always starts from the saved lock-in, never from a stale view.
  let pick = {};
  let lock = { timeId: null, activity: 'none', note: '' };
  let remEdit = null; // { at, who } while the reminders' "Muuta" is open (survives the 20 s refresh)
  const lang = t.lang;
  const partner = app.partner?.name || '';

  const main = h('main', { class: 'page creator' });
  root.replaceChildren(main);

  async function refresh(force = false, poll = false) {
    if (!force && (document.visibilityState !== 'visible' || data.plan.state === 'draft' || isEnded(data.plan))) return;
    try {
      // ?poll=1: the 20 s background refresh isn't me opening the plan ("Avattu" for her)
      const d = await api('GET', `/api/plans/${data.plan.id}${poll ? '?poll=1' : ''}`);
      if (JSON.stringify(d) === JSON.stringify(data)) return;
      data = d;
      if (!force && main.querySelector('.lockin')?.contains(document.activeElement)) return; // don't disturb typing
      render();
    } catch (e) {
      if (e.status === 404) go({});
    }
  }
  const timer = setInterval(() => refresh(false, true), POLL_MS);
  const onVis = () => { if (document.visibilityState === 'visible') refresh(); };
  document.addEventListener('visibilitychange', onVis);
  addEventListener('focus', onVis);
  onCleanup(() => { clearInterval(timer); document.removeEventListener('visibilitychange', onVis); removeEventListener('focus', onVis); });

  function render() {
    const { plan } = data;
    if (isEnded(plan)) clearInterval(timer); // closed / expired: nothing changes any more
    const resp = data.responses?.[0];
    const status = data.status;
    const more = iconBtn('more', t('common.more'), () => moreMenu(plan));
    const children = [topBar(t, '', true, more)];

    const reply = plan.state === 'open' && resp && chosenReply(plan.body, resp.answers);
    children.push(h('div', { class: 'plan-head' },
      reply
        ? h('span', { class: 'pill pill-tag-' + reply.tag }, t('a.' + reply.tag)) // invite: her answer's tag
        : h('span', { class: `pill pill-${status}` }, t('status.' + status)),
      h('h1', { class: 'plan-title' }, plan.title)));

    if (plan.state === 'confirmed' || plan.state === 'cancelled') {
      children.push(dateCard({
        t, plan, partnerName: partner,
        actions: cardActions(t, plan, partner, true, [
          h('button', { type: 'button', class: 'btn', onclick: () => { pick = {}; rescheduling = true; render(); main.querySelector('.lockin')?.scrollIntoView({ block: 'start' }); } }, icon('edit'), t('c.reschedule')),
          plan.state === 'confirmed' && h('button', { type: 'button', class: 'btn ghost danger-text', onclick: () => cancelDate(plan) }, t('c.cancelDate')),
        ], data.icsUrl),
      }));
      if (plan.state === 'confirmed' && data.reminders) children.push(remindersCard(plan));
    } else if (isEnded(plan)) {
      children.push(endedCard(t, plan, retimeButton(plan, 'btn')));
    } else if (plan.state === 'draft') {
      children.push(
        h('p', { class: 'hint-box' }, t(plan.ready ? 'c.readyHint' : 'c.draftHint', { name: partner })),
        h('div', { class: 'row-actions' },
          h('button', { type: 'button', class: 'btn primary', onclick: (e) => sendDraft(plan, e.currentTarget) }, icon('send'), t('c.send')),
          h('button', { type: 'button', class: 'btn', onclick: () => go({ p: plan.id, v: 'edit' }) }, icon('edit'), t('common.edit')),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => previewDraft(plan) }, icon('eye'), t('b.preview'))),
        readySwitch(plan));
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

  /**
   * "Muistutukset": each reminder (when, who it goes to, sent / not sent), why someone included gets
   * none (reminders off, no Telegram, paused), and "Muuta" for the timing and who.
   */
  function remindersCard(plan) {
    const r = data.reminders;
    const me = app.me.id;
    const names = (ids) => [...ids].sort((a, b) => (b === me) - (a === me)).map((id) => (id === me ? t('r.you') : partner));
    const who = (ids) => (ids.length ? t('r.who', { list: names(ids).join(` ${t('a.and')} `) }) : t('r.nobody'));
    // what was done comes first (a reminder sent before a "Muuta" stays "lähetetty"), then why one is skipped
    const done = (it) => Object.values(it.done || {});
    const status = (it) => {
      const vals = done(it);
      if (vals.length) return t(vals.every((v) => v === 'sent') ? 'r.sent' : vals.includes('missed') ? 'r.missed' : 'r.failed');
      if (it.skip) return t(it.skip === 'passed' ? 'r.skipPassed' : 'r.skipAfterStart');
      return null; // still ahead
    };
    const notes = r.members.filter((m) => m.included && m.state !== 'ok').map((m) => {
      const mine = m.id === me;
      const key = { off: 'Off', no_tg: 'NoTg', paused: 'Paused', opted_out: 'OptedOut' }[m.state];
      return h('p', { class: 'rem-note muted' }, t((mine ? 'r.you' : 'r.') + key, { name: partner }));
    });
    const head = h('div', { class: 'card-head' },
      h('h2', {}, icon('bell'), t('r.title')),
      !remEdit && h('button', { type: 'button', class: 'btn small ghost', onclick: () => { remEdit = { at: [...r.at], who: r.who }; render(); } }, icon('edit'), t('r.change')));
    if (remEdit) {
      const save = async (btn) => {
        btn.disabled = true;
        try {
          const res = await api('PUT', `/api/plans/${plan.id}/reminders`, remEdit);
          data = { ...data, reminders: res.reminders };
          remEdit = null;
          render();
          toast(t('r.saved'));
        } catch (e) { toast(errorText(t, e)); btn.disabled = false; }
      };
      const saveBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => save(saveBtn) }, icon('check'), t('common.save'));
      return h('section', { class: 'card reminders' }, head,
        h('div', { class: 'field' }, h('span', { class: 'label' }, t('b.reminders')), timingChips(t, remEdit.at, (at) => { remEdit.at = at; })),
        h('div', { class: 'field' }, h('span', { class: 'label' }, t('rem.who')), whoSeg(t, remEdit.who, partner, (v) => { remEdit.who = v; })),
        h('p', { class: 'hint' }, t('r.changeHint')),
        h('div', { class: 'row-actions' }, saveBtn, h('button', { type: 'button', class: 'btn ghost', onclick: () => { remEdit = null; render(); } }, t('common.cancel'))));
    }
    return h('section', { class: 'card reminders' }, head,
      r.items.length
        ? h('ul', { class: 'rem-list' }, r.items.map((it) => {
          const s = status(it);
          const vals = done(it);
          const skipped = it.skip && !vals.length;
          return h('li', { class: 'rem-item' + (skipped ? ' is-skipped' : '') },
            h('span', { class: 'rem-when' }, fmtWhen(t, lang, it.at, app.tz)),
            !skipped && h('span', { class: 'rem-who' }, who(vals.length ? Object.keys(it.done) : it.to)),
            s && h('span', { class: 'rem-status' + (vals.length && vals.every((v) => v === 'sent') ? ' ok' : '') }, s));
        }))
        : h('p', { class: 'muted' }, t('r.none')),
      notes);
  }

  function readySwitch(plan) {
    const id = 'ready-' + plan.id;
    return h('label', { class: 'switch', for: id },
      h('input', { type: 'checkbox', role: 'switch', id, checked: plan.ready, onchange: async (e) => {
        const want = e.target.checked;
        try {
          const r = await api('POST', `/api/plans/${plan.id}/ready`, { ready: want });
          data = { ...data, plan: { ...data.plan, ready: r.ready }, status: r.ready ? 'ready' : 'draft' };
          render();
        } catch (err) { e.target.checked = !want; toast(errorText(t, err)); }
      } }),
      h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', {}, t('c.markReady')));
  }

  async function sendDraft(plan, btn) {
    btn.disabled = true;
    try {
      if (await sendPlans(t, [{ id: plan.id, title: plan.title, body: plan.body }])) await refresh(true);
    } finally { btn.disabled = false; }
  }

  async function previewDraft(plan) {
    const tp = await tFor(plan.lang);
    const v = renderAnswer({
      t: tp, preview: true, creatorName: app.me.name, partnerName: partner, tz: app.tz,
      plan: { ...plan, title: plan.title || tp('b.headlinePh'), body: cleanBody(plan.body) },
      onClosePreview: () => { v.el.remove(); main.hidden = false; scrollTo(0, 0); },
    });
    main.hidden = true;
    root.append(v.el);
    scrollTo(0, 0);
    v.el.querySelector('.preview-banner button')?.focus();
  }

  /** Delivery of the plan message and when she opened it ("Lähetetty Telegramiin …", "Sam avasi …"). */
  function trackLines() {
    const when = (ms) => fmtWhen(t, lang, ms, app.tz);
    const d = data.delivery;
    const dm = d && {
      sent: () => t('c.dmSent', { when: when(d.at) }),
      failed: () => t('c.dmFailed'),
      blocked: () => t('c.dmBlocked', { name: partner }),
      none: () => t('c.dmNone'),
    }[d.status]?.();
    const v = data.partnerViews;
    const seen = v
      ? t('c.seenFirst', { name: partner, when: when(v.first) }) + (v.last - v.first > 5 * 60 * 1000 ? ` · ${t('c.seenLast', { when: when(v.last) })}` : '')
      : t('c.notSeen', { name: partner });
    return h('div', { class: 'track' },
      dm && h('p', { class: 'track-line' + (d.status === 'sent' ? '' : ' warn') }, icon(d.status === 'sent' ? 'send' : 'x'), h('span', {}, dm)),
      h('p', { class: 'track-line' }, icon('eye'), h('span', {}, seen)));
  }

  function answersSection(plan, resp, status) {
    const answers = resp?.answers || {};
    const isDraft = plan.state === 'draft';
    const statusText = {
      waiting: t('c.noAnswerYet'), in_progress: t('c.answering', { name: partner }),
      final: t('c.sentAt', { name: partner }), updated: t('c.updatedAt', { name: partner }), nofit: t('c.sentAt', { name: partner }),
    }[status];
    const ended = isEnded(plan);
    return h('section', { class: 'card answers' },
      h('div', { class: 'card-head' },
        h('h2', {}, t(isDraft ? 'c.contents' : 'c.answers')),
        !isDraft && !ended && h('span', { class: 'live' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), t('c.live'))),
      statusText && h('p', { class: 'muted' }, statusText),
      !isDraft && trackLines(),
      isInvite(plan.body) ? inviteAnswer(plan, answers) : answerableQuestions(plan.body).map((q) => {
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
            suggestionList(a),
            a.other && h('p', { class: 'ans-other' }, icon('speech'), h('span', {}, a.other)));
        }
        return h('div', { class: 'ans-block' }, label,
          h('ul', { class: 'ans-list' }, q.options.map((o) => {
            const on = (a.sel || []).includes(o.id);
            return h('li', { class: 'ans-item' + (on ? ' on' : ''), 'data-state': on ? 'yes' : '' },
              h('span', { class: 'ans-chip', 'aria-hidden': 'true' }, on ? icon('check') : ''), h('span', { class: on ? 'strong' : 'muted' }, o.label),
              h('span', { class: 'sr-only' }, on ? ` (${t('a.yes')})` : ''));
          })),
          suggestionList(a),
          a.other && h('p', { class: 'ans-other' }, icon('speech'), h('span', {}, a.other)));
      }));
  }

  /** "{name} ehdotti" — her own times and options, marked by the chip (no inflected names). */
  const sugChip = () => h('span', { class: 'sug-chip' }, t('a.suggestedBy', { name: partner }));
  function suggestionList(a) {
    const times = suggestedTimes(a), own = ownOptions(a);
    if (!times.length && !own.length) return null;
    return h('ul', { class: 'ans-list sug-list' },
      times.map((s) => h('li', { class: 'ans-item', 'data-state': 'suggested' },
        h('span', { class: 'ans-chip chip-sug', 'aria-hidden': 'true' }, icon('speech')),
        h('span', { class: 'strong' }, fmtSlot(t, lang, s)), sugChip(),
        isPastSlot(s, app.tz) && h('span', { class: 'sug-chip past' }, t('c.passed')))),
      own.map((o) => h('li', { class: 'ans-item', 'data-state': 'suggested' },
        h('span', { class: 'ans-chip chip-sug', 'aria-hidden': 'true' }, icon('speech')),
        h('span', { class: 'strong' }, o.label, o.place ? h('span', { class: 'muted' }, ` · ${o.place}`) : null), sugChip())));
  }

  /** Invite: the time and her chosen button (tag color + label). */
  function inviteAnswer(plan, answers) {
    const q = plan.body.questions[0];
    const slot = q?.options[0];
    const r = chosenReply(plan.body, answers);
    const other = answers[q?.id]?.other;
    return h('div', { class: 'ans-block' },
      slot && h('h3', { class: 'ans-q' }, fmtSlot(t, lang, slot)),
      h('ul', { class: 'ans-list' },
        h('li', { class: 'ans-item', 'data-state': r?.tag || '' },
          answerChip(t, r?.tag), h('span', { class: r ? 'strong' : 'muted' }, r ? r.label : '–'))),
      suggestionList(answers[q?.id]),
      other && h('p', { class: 'ans-other' }, icon('speech'), h('span', {}, other)));
  }

  function lockinSection(plan, resp, enabled) {
    const body = plan.body;
    const answers = resp?.answers || {};
    const tq = body.questions.find((q) => q.kind === 'time' && q.options.length);
    const aq = body.questions.find((q) => q.role === 'activity');
    const sec = h('section', { class: 'card lockin', 'aria-labelledby': 'lockin-h' }, h('h2', { id: 'lockin-h' }, t(rescheduling ? 'c.reschedule' : 'c.lockin')));
    let checkTime = () => {}, saveBtnRef = null; // the reschedule form's end-before-start check
    if (!enabled) { sec.append(h('p', { class: 'muted' }, t('c.lockinWait', { name: partner }))); return sec; }
    if (!tq) { sec.append(h('p', { class: 'muted' }, t('c.noTimes'))); return sec; }
    // every time "no" and nothing (still ahead) suggested by her: a new time, or close it
    if (!rescheduling && plan.state === 'open' && nothingLockable(body, answers, { tz: app.tz })) {
      sec.append(
        h('p', { class: 'muted' }, t('c.nothingLockable', { name: partner })),
        h('div', { class: 'row-actions' },
          retimeButton(plan, 'btn primary'),
          h('button', { type: 'button', class: 'btn ghost', onclick: () => closePlan(plan) }, t('c.closePlan'))));
      return sec;
    }

    // my times (with her answer) and the times she suggested; her suggestions that have passed aren't offered
    const slots = timeChoices(body, answers, { tz: app.tz }).filter((s) => !(s.suggested && s.past))
      .sort((x, y) => (rankOf(x) - rankOf(y)) || (x.date + x.start).localeCompare(y.date + y.start));
    const c = plan.confirmed;
    // activities: mine she picked first, then her own, then the rest of mine
    const acts = activityChoices(body, answers).sort((x, y) => (y.picked - x.picked) || (x.suggested - y.suggested));
    const other = aq ? answers[aq.id]?.other : '';
    const actValid = (v) => v === 'none' || (v === 'other' && !!other) || (v?.startsWith('o:') && acts.some((o) => 'o:' + o.id === v));
    const firstPicked = acts.find((o) => o.picked);

    // Defaults from the saved lock-in (reschedule) or from her current answers (first lock-in).
    const def = {
      timeId: c?.timeId && slots.some((s) => s.id === c.timeId) ? c.timeId : (slots.find((s) => s.answer !== 'no')?.id || null),
      activity: c
        ? (c.activityId ? 'o:' + c.activityId : c.activityOther ? 'other' : 'none')
        : firstPicked ? 'o:' + firstPicked.id : other ? 'other' : acts.length ? 'o:' + acts[0].id : 'none',
      note: c?.note || '',
    };
    if (!actValid(def.activity)) def.activity = other ? 'other' : 'none';
    lock = {
      timeId: pick.timeId && slots.some((s) => s.id === pick.timeId) ? pick.timeId : def.timeId,
      activity: actValid(pick.activity) ? pick.activity : def.activity,
      note: pick.note ?? def.note,
    };

    // One-line summary of what will be saved, updated as you pick.
    const summary = h('p', { class: 'lockin-summary', 'aria-live': 'polite' });
    const paintSummary = () => {
      const s = lock.slot ? (lock.slot.date && lock.slot.start ? lock.slot : null) : slots.find((x) => x.id === lock.timeId);
      const act = lock.activity === 'other' ? other
        : lock.activity?.startsWith('o:') ? acts.find((o) => 'o:' + o.id === lock.activity)?.label : '';
      summary.textContent = s ? [fmtSlot(t, lang, s), act].filter(Boolean).join(' · ') : t('c.pickTimeFirst');
    };
    const choose = (key, value) => () => { pick[key] = value; lock[key] = value; paintSummary(); };

    // An invite has one time of mine: no picker, unless she suggested times of her own.
    // Rescheduling an invite edits that one time (and place/link).
    const mine = tq.options[0];
    if (isInvite(body) && (rescheduling || slots.length === 1)) {
      lock.timeId = mine.id;
      lock.slot = null;
      if (rescheduling) {
        const base = { date: c?.date || mine.date, start: c?.start || mine.start, end: c?.end || '', place: c?.place || '', link: c?.link || '' };
        lock.slot = { ...base, ...(pick.slot || {}) };
        // the start moves the end with it (same duration); an end before the start blocks saving
        const timeWarn = h('p', { class: 'notice warn time-warn', role: 'alert', hidden: true }, t('b.endBeforeStart'));
        const setField = (k, v) => { pick.slot = { ...(pick.slot || {}), [k]: v }; lock.slot[k] = v; };
        const set = (k) => (e) => {
          const v = e.target.value;
          if (k === 'start') {
            const moved = shiftedEnd(lock.slot.end, lock.slot.start, v);
            if (moved) { setField('end', moved); const endEl = sec.querySelector('#lock-end'); if (endEl) endEl.value = moved; }
          }
          setField(k, v);
          checkTime();
          paintSummary();
        };
        checkTime = () => {
          const bad = endBeforeStart(lock.slot);
          timeWarn.hidden = !bad;
          const endEl = sec.querySelector('#lock-end');
          endEl?.setAttribute('aria-invalid', String(bad));
          endEl?.setCustomValidity(bad ? t('b.endBeforeStart') : '');
          if (saveBtnRef) saveBtnRef.disabled = bad;
        };
        const input = (k, type, extra = {}) => h('input', { id: 'lock-' + k, type, class: 'input', value: lock.slot[k], oninput: set(k), onchange: set(k), ...extra });
        const link = input('link', 'url', { inputmode: 'url', placeholder: 'https://…', maxlength: LIMITS.link });
        link.addEventListener('blur', () => {
          const n = normalizeLink(link.value);
          link.setCustomValidity(link.value && !n ? t('b.linkInvalid') : '');
          if (link.value && !n) link.reportValidity();
          if (n) { link.value = n; set('link')({ target: link }); }
        });
        const lbl = (k, text, opt) => h('label', { for: 'lock-' + k }, text, opt && h('span', { class: 'opt-hint' }, ' · ', t('common.optional')));
        sec.append(
          h('div', { class: 'time-grid' },
            h('label', { class: 'mini' }, h('span', {}, t('b.date')), input('date', 'date', { required: true })),
            h('label', { class: 'mini' }, h('span', {}, t('b.start')), input('start', 'time', { step: 300, required: true })),
            h('label', { class: 'mini' }, h('span', {}, t('b.end')), input('end', 'time', { step: 300 }))),
          timeWarn,
          h('div', { class: 'field' }, lbl('place', t('b.place'), true), input('place', 'text', { maxlength: LIMITS.place, autocomplete: 'off' })),
          h('div', { class: 'field' }, lbl('link', t('b.link'), true), link));
      }
    } else sec.append(h('fieldset', { class: 'pick' },
      h('legend', {}, t('c.pickTime')),
      slots.map((s) => radioCard('lock-time', s.id, lock.timeId === s.id, choose('timeId', s.id),
        h('span', { class: 'pick-main' }, fmtSlot(t, lang, s)), s.suggested ? sugChip() : answerChip(t, s.answer)))));

    if (aq && (acts.length || other)) {
      sec.append(h('fieldset', { class: 'pick' },
        h('legend', {}, t('c.pickActivity')),
        acts.map((o) => radioCard('lock-act', 'o:' + o.id, lock.activity === 'o:' + o.id, choose('activity', 'o:' + o.id),
          h('span', { class: 'pick-main' }, o.label), o.suggested ? sugChip() : o.picked ? answerChip(t, 'yes') : null)),
        other && radioCard('lock-act', 'other', lock.activity === 'other', choose('activity', 'other'),
          h('span', { class: 'pick-main' }, t('c.ownIdea', { text: other })), answerChip(t, 'yes')),
        radioCard('lock-act', 'none', lock.activity === 'none', choose('activity', 'none'),
          h('span', { class: 'pick-main muted' }, t('c.noActivity')))));
    }

    sec.append(h('div', { class: 'field' },
      h('label', { for: 'lock-note' }, t('c.note'), h('span', { class: 'opt-hint' }, ' · ', t('common.optional'))),
      fmtTextarea(h('textarea', { id: 'lock-note', class: 'input', rows: 1, maxlength: rawCap(LIMITS.optNote), placeholder: t('c.notePh'), value: lock.note, oninput: (e) => { pick.note = lock.note = e.target.value; autoGrow(e.target); } }), t)));
    paintSummary();

    const btn = h('button', { type: 'button', class: 'btn primary big', onclick: () => doConfirm(plan, btn) },
      rescheduling ? [icon('check'), t('c.saveNew')] : [icon('lock'), t('c.confirm')]);
    saveBtnRef = btn;
    checkTime();
    sec.append(summary, h('div', { class: 'lockin-actions' },
      rescheduling && h('button', { type: 'button', class: 'btn ghost', onclick: () => { pick = {}; rescheduling = false; render(); } }, t('common.cancel')),
      btn));
    return sec;
  }

  async function doConfirm(plan, btn) {
    if (!lock.timeId) { toast(t('c.pickTimeFirst')); return; }
    // her answer to the chosen time was Maybe or No: ask first ("Sam vastasi Ehkä. Lukitaanko silti?")
    if (plan.state === 'open') {
      const answer = timeChoices(plan.body, data.responses?.[0]?.answers || {}, { tz: app.tz }).find((s) => s.id === lock.timeId)?.answer;
      if ((answer === 'maybe' || answer === 'no')
        && !(await confirmDialog(t, { title: t(answer === 'maybe' ? 'c.confirmMaybe' : 'c.confirmNo', { name: partner }), ok: t('c.confirm') }))) return;
    }
    btn.disabled = true;
    try {
      const body = { timeId: lock.timeId, note: lock.note };
      if (lock.slot) {
        if (!lock.slot.date || !lock.slot.start) { toast(t('c.pickTimeFirst')); btn.disabled = false; return; }
        body.slot = { ...lock.slot, link: normalizeLink(lock.slot.link) };
      }
      if (lock.activity?.startsWith('o:')) body.activityId = lock.activity.slice(2);
      else if (lock.activity === 'other') body.activityOther = true;
      const r = await api('POST', `/api/plans/${plan.id}/confirm`, body);
      pick = {};
      rescheduling = false;
      data = { ...data, plan: r.plan, status: 'confirmed', icsUrl: r.icsUrl };
      render();
      scrollTo(0, 0);
      toast(t('c.confirmed'));
    } catch (e) {
      toast(errorText(t, e));
      btn.disabled = false;
    }
  }

  /** "Ehdota toista aikaa": the same plan as a new draft, its time cleared, in the builder. */
  function retimeButton(plan, cls) {
    return h('button', { type: 'button', class: cls, onclick: () => go({ p: 'new', from: plan.id, retime: '1' }) }, icon('calendar'), t('c.retime'));
  }

  /** "Sulje suunnitelma" → "Ei käynyt" (Menneet ja perutut). Nothing is sent to her. */
  async function closePlan(plan) {
    if (!(await confirmDialog(t, { title: t('c.closeConfirm'), subject: plan.title, body: t('c.closeConfirmBody'), ok: t('c.closePlan') }))) return;
    try {
      const r = await api('POST', `/api/plans/${plan.id}/close`, {});
      data = { ...data, plan: r.plan, status: 'closed' };
      render();
      scrollTo(0, 0);
      toast(t('c.closedToast'));
    } catch (e) { toast(errorText(t, e)); }
  }

  async function cancelDate(plan) {
    if (!(await confirmDialog(t, { title: t('c.cancelConfirm'), subject: plan.title, ok: t('c.cancelDate'), danger: true }))) return;
    try {
      const r = await api('POST', `/api/plans/${plan.id}/cancel`, {});
      data = { ...data, plan: r.plan, status: 'cancelled', icsUrl: null };
      render();
      toast(t('c.cancelled'));
    } catch (e) { toast(errorText(t, e)); }
  }

  async function sharePlan(plan) {
    try {
      const { shareUrl } = await api('GET', `/api/plans/${plan.id}/share`);
      await shareLink(t, { title: t('app.title'), text: t('b.shareText', { title: plan.title }), url: shareUrl });
    } catch (e) { toast(errorText(t, e)); }
  }

  async function moreMenu(plan) {
    const locked = plan.state === 'confirmed' || plan.state === 'cancelled';
    const choice = await dialog({
      title: plan.title,
      buttons: [
        (plan.state === 'open' || plan.state === 'draft') && { label: t('c.edit'), value: 'edit', cls: 'ghost' },
        locked && { label: t('c.shareAgain'), value: 'personal', cls: 'ghost' }, // her personal plan link
        locked && { label: t('c.newCardLink'), value: 'newCard', cls: 'ghost' },
        { label: t('common.duplicate'), value: 'dup', cls: 'ghost' },
        { label: t('common.delete'), value: 'del', cls: 'ghost danger-text' },
        { label: t('common.close'), value: 'close', cls: '' },
      ].filter(Boolean),
    });
    if (choice === 'edit') go({ p: plan.id, v: 'edit' });
    if (choice === 'personal') sharePlan(plan);
    if (choice === 'newCard' && await confirmDialog(t, { title: t('c.newCardLinkConfirm'), ok: t('c.newCardLink') })) shareConfirmed(t, plan, { rotate: true });
    if (choice === 'dup') go({ p: 'new', from: plan.id });
    if (choice === 'del' && await confirmDialog(t, { title: t('ov.deleteConfirm'), subject: plan.title, body: t('ov.deleteConfirmBody'), ok: t('common.delete'), danger: true })) {
      try { await api('DELETE', `/api/plans/${plan.id}`); toast(t('ov.deleted')); go({}); } catch (e) { toast(errorText(t, e)); }
    }
  }

  render();
}

function answerChip(t, v) {
  const ic = { yes: 'check', maybe: 'maybe', no: 'x' }[v];
  return h('span', { class: 'ans-chip chip-' + (v || 'none') }, ic ? icon(ic) : '–', h('span', { class: 'sr-only' }, v ? t('a.' + v) : ''));
}

/** The lock-in note is formatted text: Ctrl/Cmd+B / I / K work in it. */
function fmtTextarea(ta, t) { fmtShortcuts(ta, t); return ta; }

function radioCard(name, value, checked, onchange, ...content) {
  const id = `${name}-${value}`.replace(/[^\w-]/g, '_');
  return h('label', { class: 'radio-card', for: id },
    h('input', { type: 'radio', id, name, value, checked, onchange }),
    h('span', { class: 'radio-dot', 'aria-hidden': 'true' }),
    content);
}
