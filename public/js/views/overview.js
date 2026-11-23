// Plans overview + settings sheet.
import { h, fill, icon, brandIcon, iconBtn, toast, confirmDialog, dialog, shareLink, copyText } from '../ui.js';
import { api, errorText } from '../api.js';
import { app, tFor, go, href, lsGet, lsSet, onCleanup, hashParams, setUrlSilently } from '../state.js';
import { fmtSlot, todayIn, fmtWhen as fmtWhenShared } from '../shared/fmt.js';
import { sendPlans } from '../send.js';
import { timingChips } from '../reminders-ui.js';
import { DEFAULT_MEMBER } from '../shared/reminders.js';

const ORDER = ['action', 'toAnswer', 'answered', 'upcoming', 'open', 'drafts', 'past'];

export async function renderOverview(root) {
  const t = await tFor(app.lang);
  const main = h('main', { class: 'page overview' });
  root.replaceChildren(main);

  // Instant paint from the localStorage cache, then refresh.
  const cacheKey = 'plans.' + app.me.id;
  let plans = lsGet(cacheKey, null);
  if (plans) render();
  async function load() {
    try {
      const r = await api('GET', '/api/plans');
      plans = r.plans;
      lsSet(cacheKey, plans.slice(0, 50));
      render();
    } catch (e) {
      if (!plans) main.replaceChildren(h('p', { class: 'empty' }, errorText(t, e)));
      else toast(errorText(t, e));
    }
  }
  const onVis = () => { if (document.visibilityState === 'visible') load(); };
  document.addEventListener('visibilitychange', onVis);
  onCleanup(() => document.removeEventListener('visibilitychange', onVis));
  load();

  function group(p) {
    const today = todayIn(app.tz);
    if (p.state === 'draft') return 'drafts';
    if (p.state === 'cancelled' || p.state === 'closed' || p.state === 'expired') return 'past';
    if (p.state === 'confirmed') return p.confirmed?.date >= today ? 'upcoming' : 'past';
    if (p.isCreator) return ['final', 'updated', 'nofit'].includes(p.status) ? 'action' : 'open'; // "Ei käy": my move (new time or close)
    return p.status === 'final' || p.status === 'updated' ? 'answered' : 'toAnswer';
  }

  function subtitle(p) {
    const lang = t.lang;
    if (p.confirmed && p.state === 'confirmed') return fmtSlot(t, lang, p.confirmed);
    if (p.reply && p.state === 'open') return h('span', { class: 'reply-sub tag-' + p.reply.tag }, h('span', { class: 'reply-dot', 'aria-hidden': 'true' }), p.reply.label);
    if (p.sentAt && ['final', 'updated', 'nofit'].includes(p.status)) {
      return t('ov.answeredOn', { date: fmtSlot(t, lang, { date: todayIn(app.tz, p.sentAt) }) });
    }
    // mine, not answered yet: has she opened it?
    if (p.isCreator && p.state === 'open' && p.status === 'waiting') {
      const seen = p.seenAt ? t('ov.seen', { when: fmtWhenShared(t, lang, p.seenAt, app.tz) }) : t('ov.notSeen');
      return p.answerBy ? `${seen} · ${t('ov.answerBy', { date: fmtSlot(t, lang, { date: p.answerBy }) })}` : seen;
    }
    if (p.answerBy && p.state === 'open') return t('ov.answerBy', { date: fmtSlot(t, lang, { date: p.answerBy }) });
    return '';
  }

  /** Answered invite → her answer's tag (Kyllä / Ehkä / Ei); a plan she hasn't opened yet → "Uusi". */
  function badge(p) {
    if (p.state === 'open' && p.reply) return h('span', { class: 'pill pill-tag-' + p.reply.tag }, t('a.' + p.reply.tag));
    if (!p.isCreator && p.state === 'open' && p.status === 'waiting') return h('span', { class: 'pill pill-new' }, t('status.new'));
    return h('span', { class: `pill pill-${p.status}` }, t('status.' + p.status));
  }

  function row(p) {
    const sub = subtitle(p);
    return h('li', { class: 'plan-row' },
      h('a', { class: 'plan-link', href: href({ p: p.id }) },
        h('span', { class: 'plan-row-text' },
          h('span', { class: 'plan-row-title' }, p.title || t('ov.untitled')),
          sub && h('span', { class: 'plan-row-sub' }, sub)),
        badge(p)),
      p.isCreator && iconBtn('more', t('common.more'), () => rowMenu(p)));
  }

  async function rowMenu(p) {
    const choice = await dialog({
      title: p.title || t('ov.untitled'),
      buttons: [
        p.state === 'draft' && { label: t('c.send'), value: 'send', cls: 'primary' },
        p.state === 'draft' && { label: t(p.ready ? 'c.unmarkReady' : 'c.markReady'), value: 'ready', cls: 'ghost' },
        { label: t('common.duplicate'), value: 'dup', cls: 'ghost' },
        { label: t('common.delete'), value: 'del', cls: 'ghost danger-text' },
        { label: t('common.close'), value: 'close' },
      ].filter(Boolean),
    });
    if (choice === 'send' && await sendPlans(t, [p])) load();
    if (choice === 'ready') {
      try {
        const r = await api('POST', `/api/plans/${p.id}/ready`, { ready: !p.ready });
        p.ready = r.ready; p.status = r.ready ? 'ready' : 'draft';
        lsSet(cacheKey, plans);
        render();
      } catch (e) { toast(errorText(t, e)); }
    }
    if (choice === 'dup') go({ p: 'new', from: p.id });
    if (choice === 'del' && await confirmDialog(t, { title: t('ov.deleteConfirm'), subject: p.title || t('ov.untitled'), body: t('ov.deleteConfirmBody'), ok: t('common.delete'), danger: true })) {
      try {
        await api('DELETE', `/api/plans/${p.id}`);
        plans = plans.filter((x) => x.id !== p.id);
        lsSet(cacheKey, plans);
        render();
        toast(t('ov.deleted'));
      } catch (e) { toast(errorText(t, e)); }
    }
  }

  function render() {
    const groups = new Map();
    for (const p of plans) {
      const g = group(p);
      if (!groups.has(g)) groups.set(g, []);
      groups.get(g).push(p);
    }
    if (groups.has('drafts')) groups.get('drafts').sort((a, b) => (b.ready - a.ready) || (b.updatedAt - a.updatedAt));
    if (groups.has('upcoming')) groups.get('upcoming').sort((a, b) => (a.confirmed.date + a.confirmed.start).localeCompare(b.confirmed.date + b.confirmed.start));
    fill(main,
      h('header', { class: 'ov-head' },
        h('div', {},
          h('p', { class: 'eyebrow brand' }, brandIcon(), t('app.title')),
          h('h1', {}, t('ov.title'))),
        iconBtn('gear', t('ov.settings'), () => settings(t))),
      app.me.canPropose && app.scope === '*' && h('a', { class: 'btn primary big new-btn', href: href({ p: 'new' }) }, icon('plus'), t('ov.new')),
      plans.length === 0 && h('p', { class: 'empty' }, app.me.canPropose ? t('ov.empty') : t('ov.emptyAnswerer')),
      ORDER.filter((g) => groups.has(g)).map((g) => h('section', { class: 'ov-group' },
        h('h2', { class: 'ov-group-title' }, groupTitle(g)),
        g === 'drafts' && sendReadyButton(groups.get(g)),
        h('ul', { class: 'plan-list' }, groups.get(g).map(row)))));
  }

  // The answerer sees her own wording: "Odottaa vahvistusta", "Sovitut".
  function groupTitle(g) {
    if (g === 'upcoming' && !app.me.canPropose) return t('ov.group.upcomingAnswerer');
    return t('ov.group.' + g);
  }

  function sendReadyButton(drafts) {
    const ready = drafts.filter((p) => p.ready && p.isCreator);
    if (!ready.length || app.scope !== '*') return null;
    return h('button', { type: 'button', class: 'btn primary send-ready', onclick: async (e) => {
      e.currentTarget.disabled = true;
      try { if (await sendPlans(t, ready)) await load(); } finally { render(); }
    } }, icon('send'), t('ov.sendReady', { n: ready.length }));
  }
}

/**
 * ⚙ Asetukset (also from a plan's reminders card, and in the Mini App from a reminder's
 * "Muistutusasetukset" / the bot's /asetukset). Resolves when it closes. section 'reminders': scrolled there.
 */
export async function settings(t, { section = null } = {}) {
  // The view underneath (route + scroll), recorded now and restored exactly on close, however the
  // page was reached (overview, a plan link, a Telegram button / start parameter) and however the
  // sheet closes (Sulje, Esc, Telegram's back button).
  const view = { ...(app.view || {}) }, y = scrollY;
  let relang = false;
  const langSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('set.language') },
    ['fi', 'en'].map((l) => h('button', {
      type: 'button', class: 'seg-btn', 'aria-pressed': String(app.lang === l),
      onclick: async () => {
        try { await api('PATCH', '/api/me', { lang: l }); } catch (e) { toast(errorText(t, e)); return; }
        app.lang = l; app.me.lang = l; document.documentElement.lang = l;
        relang = true; // re-rendered on close: the same view, in the new language
        document.querySelector('dialog.dlg')?.close();
      },
    }, t('lang.' + l))));

  const linkRow = (label, member) => {
    // "Kutsu voimassa su 29.11. klo 21.30 asti" while an unused invite exists
    const invite = h('span', { class: 'muted small-text' });
    const paintInvite = () => {
      const exp = member.telegram?.inviteExpiresAt;
      invite.hidden = !exp;
      // already connected + a pending invite: it's a *new* one (using it would move the connection)
      invite.textContent = exp ? t(member.telegram?.linked ? 'set.inviteValidNew' : 'set.inviteValid', { when: fmtWhen(t, exp) }) : '';
    };
    paintInvite();
    return h('div', { class: 'link-row' },
      h('span', {}, label),
      app.telegramBot && h('span', { class: 'muted small-text' + (member.telegram?.blocked ? ' warn-text' : '') },
        member.telegram?.blocked ? t('set.tgBlocked') : member.telegram?.linked ? '✓ ' + t('set.tgLinked') : t('set.tgNotLinked')),
      app.telegramBot && invite,
      h('div', { class: 'link-row-btns' },
        !app.inTelegram && h('button', { type: 'button', class: 'btn small', onclick: () => memberLink(t, member.id, false, label) }, icon('share'), t('common.share')),
        app.telegramBot && h('button', { type: 'button', class: 'btn small', onclick: () => tgInvite(t, member, paintInvite) }, icon('send'), t('set.tgInvite')),
        h('button', { type: 'button', class: 'btn small ghost', onclick: () => memberLink(t, member.id, true, label) }, t('set.rotate'))));
  };

  // my own reminders: on/off and the default timing of my new plans
  const rem = { on: true, ...(app.me.reminders || DEFAULT_MEMBER), at: [...(app.me.reminders || DEFAULT_MEMBER).at] };
  const saveRem = async () => {
    try { await api('PATCH', '/api/me', { reminders: rem }); app.me.reminders = { ...rem }; } catch (e) { toast(errorText(t, e)); }
  };
  const remId = 'set-rem-on';
  const chips = timingChips(t, rem.at, (at) => { rem.at = at; saveRem(); });
  const remField = h('div', { class: 'field set-reminders' },
    h('label', { class: 'switch', for: remId },
      h('input', { type: 'checkbox', role: 'switch', id: remId, checked: rem.on, onchange: (e) => { rem.on = e.target.checked; timing.hidden = !rem.on; saveRem(); } }),
      h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', { class: 'label' }, t('set.reminders'))));
  const timing = h('div', { class: 'set-rem-timing', hidden: !rem.on },
    h('span', { class: 'muted small-text' }, t('set.remindersTiming')), chips,
    h('p', { class: 'hint' }, t('set.remindersHint')));
  remField.append(timing);

  const body = h('div', { class: 'settings' },
    h('div', { class: 'field' }, h('span', { class: 'label' }, t('set.language')), langSeg),
    remField,
    app.me.isAdmin && app.scope === '*' && h('div', { class: 'field' },
      h('span', { class: 'label' }, t('set.links')),
      app.partner && linkRow(t('set.partnerLink', { name: app.partner.name }), app.partner),
      linkRow(t('set.myLink'), app.me)));
  const shown = dialog({ title: t('set.title'), body, buttons: [{ label: t('common.close'), value: 'close', cls: 'primary' }], focusTitle: true });
  if (section === 'reminders') remField.scrollIntoView({ block: 'start' });
  await shown;
  const hp = hashParams();
  const moved = (hp.get('p') || null) !== view.p || (hp.get('v') || null) !== view.v;
  if (moved) setUrlSilently(view); // the URL lost the view (e.g. a Mini App start parameter): put it back
  if (relang || moved) await app.route();
  scrollTo(0, y);
}

/** Invite timestamp in the pair's time zone, e.g. "su 29.11. klo 21.30". */
function fmtWhen(t, ms) {
  const time = new Intl.DateTimeFormat('en-GB', { timeZone: app.tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms);
  return fmtSlot(t, t.lang, { date: todayIn(app.tz, ms), start: time });
}

/**
 * New Telegram invite (the member's earlier unused invites stop working). If they're already
 * connected, using it would move the connection to another account, so confirm first.
 */
async function tgInvite(t, member, onCreated) {
  const linked = !!member.telegram?.linked;
  if (linked && !(await confirmDialog(t, { title: t('set.tgRelinkTitle', { name: member.name }), body: t('set.tgRelinkBody'), ok: t('set.tgRelinkOk') }))) return;
  try {
    const r = await api('POST', '/api/invites', { memberId: member.id, replace: linked });
    member.telegram = { ...member.telegram, inviteExpiresAt: r.expiresAt };
    onCreated?.();
    await shareLink(t, { title: t('set.tgInvite'), text: t('set.tgInviteHint'), url: r.url });
  } catch (e) { toast(errorText(t, e)); }
}

async function memberLink(t, memberId, rotate, label) {
  if (rotate && !(await confirmDialog(t, { title: t('set.rotateConfirm'), ok: t('set.rotate'), danger: true }))) return;
  try {
    const { url } = await api('POST', `/api/members/${memberId}/link`, { rotate });
    if (!rotate) { await shareLink(t, { title: label, text: label, url }); return; }
    if (memberId === app.me.id) {
      // My own link changed: switch to it immediately (the old one no longer works).
      const k = new URLSearchParams(url.split('#')[1]).get('k');
      app.token = k; lsSet('main', k);
      history.replaceState(null, '', href({}));
    }
    await showNewLink(t, label, url);
    if (memberId === app.me.id) app.route();
  } catch (e) { toast(errorText(t, e)); }
}

/** After "Uusi linkki": the new link in a read-only field with a copy button. */
async function showNewLink(t, label, url) {
  const input = h('input', { class: 'input new-link-url', value: url, readonly: true, 'aria-label': label, onfocus: (e) => e.target.select() });
  const copy = h('button', { type: 'button', class: 'btn small', onclick: async () => {
    if (await copyText(url)) toast(t('common.copied'));
    else { input.focus(); input.select(); } // no clipboard access: select it for manual copying
  } }, icon('copy'), t('common.copy'));
  await dialog({
    title: t('set.rotated'),
    body: h('div', { class: 'new-link' }, h('p', { class: 'muted' }, label), input, copy),
    buttons: [{ label: t('common.close'), value: 'close', cls: 'primary' }],
  });
}
