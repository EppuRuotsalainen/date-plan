// Sending drafts (one or many): past-date warning → Telegram check → publish one by one → result.
// If a plan can't be delivered on Telegram, offer the web link instead.
import { h, dialog, toast, shareLink } from './ui.js';
import { api, errorText } from './api.js';
import { app } from './state.js';
import { fmtSlot } from './shared/fmt.js';
import { pastIssues } from './shared/plan.js';

/** plans: [{ id, title, body }] (plan view) or [{ id, title, issues }] (overview list). */
function issuesOf(p) {
  if (p.body) {
    const r = pastIssues(p.body, app.tz);
    return r.answerByPast || r.pastSlots.length ? { answerBy: r.answerByPast ? p.body.answerBy : null, pastSlots: r.pastSlots } : null;
  }
  return p.issues || null;
}

export function sendErrorText(t, e) {
  if (e?.code === 'invalid' && e.data?.field === 'questions') return t('b.needsContent');
  return errorText(t, e);
}

/** Returns the number of plans actually sent. */
export async function sendPlans(t, plans) {
  if (!plans.length) return 0;
  const lang = t.lang;

  // 1. Dates already in the past?
  const problems = plans.map((p) => [p, issuesOf(p)]).filter(([, i]) => i);
  if (problems.length) {
    const list = h('ul', { class: 'issue-list' }, problems.map(([p, i]) => h('li', {},
      h('strong', {}, p.title || t('ov.untitled')), ': ',
      [
        i.answerBy && t('send.pastAnswerBy', { date: fmtSlot(t, lang, { date: i.answerBy }) }),
        i.pastSlots.length && t('send.pastSlots', { n: i.pastSlots.length, list: i.pastSlots.map((s) => fmtSlot(t, lang, s)).join(', ') }),
      ].filter(Boolean).join('; '))));
    const ok = await dialog({ title: t('send.pastTitle'), body: list, buttons: [
      { label: t('common.cancel'), value: false, cls: 'ghost' },
      { label: t('send.anyway'), value: true, cls: 'primary' },
    ] });
    if (ok !== true) return 0;
  }

  // 2. Can she get it on Telegram right now? (fresh state: she may have just connected)
  try { const me = await api('GET', '/api/me'); app.partner = me.partner; app.telegramBot = me.telegramBot; } catch { /* keep cached */ }
  const name = app.partner?.name || '';
  const tgState = app.partner?.telegram || {};
  if (!(tgState.linked && tgState.dm)) {
    const ok = await dialog({
      title: t(tgState.blocked ? 'send.blockedTitle' : tgState.linked ? 'send.dmOffTitle' : 'send.noTgTitle', { name }),
      body: t('send.noTgBodyMany', { n: plans.length }),
      buttons: [
        { label: t('common.cancel'), value: false, cls: 'ghost' },
        { label: t('send.withLink'), value: true, cls: 'primary' },
      ],
    });
    if (ok !== true) return 0;
  }

  // 3. Send one by one.
  let sent = 0, viaTg = 0, shareUrl = null;
  const failed = [];
  for (const p of plans) {
    try {
      const r = await api('POST', `/api/plans/${p.id}/publish`, {});
      sent++;
      if (r.delivered) viaTg++;
      shareUrl = r.shareUrl;
    } catch (e) {
      failed.push([p, e]);
    }
  }
  if (failed.length) {
    const [p, e] = failed[0];
    toast(`${t('send.failed', { title: p.title || t('ov.untitled') })}. ${sendErrorText(t, e)}`, 5000);
  }
  if (!sent) return 0;

  // 4. Result. Anything not delivered on Telegram → offer the web link (fresh tap = share sheet works).
  if (viaTg === sent) {
    if (!failed.length) toast(t('send.doneTg', { n: sent }));
    return sent;
  }
  let url = sent === 1 ? shareUrl : null;
  if (!url && app.me?.isAdmin && app.partner) {
    try { url = (await api('POST', `/api/members/${app.partner.id}/link`, { rotate: false })).url; } catch { /* fall through */ }
  }
  const choice = await dialog({
    title: t('send.done', { n: sent }),
    body: url ? t('send.noTgBodyMany', { n: sent - viaTg }) : null,
    buttons: [
      { label: t('common.close'), value: 'close', cls: 'ghost' },
      url && { label: t('send.shareTitle'), value: 'share', cls: 'primary' },
    ].filter(Boolean),
  });
  if (choice === 'share' && url) await shareLink(t, { title: t('app.title'), text: t('set.partnerLink', { name }), url });
  return sent;
}
