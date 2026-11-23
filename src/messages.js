// Builds notification messages (Telegram HTML + plain text) in the recipient's language.
import { tFor, memberLang } from './i18n.js';
import { fmtSlot } from '../public/js/shared/fmt.js';
import { questionLabel, isInvite, chosenReply, suggestedTimes, ownOptions } from '../public/js/shared/plan.js';
import { signToken } from './token.js';

export const escHtml = (s) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const plain = (html) =>
  html.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');

const ICON = { yes: '✅', maybe: '❔', no: '❌' };

export function baseUrl(env, origin) {
  return (env.APP_URL || origin || '').replace(/\/+$/, '');
}

/** Link for a member to open a plan: a plan-scoped token link (web). */
export async function planLink(env, origin, member, planId) {
  const tok = await signToken(env.TOKEN_SECRET, { memberId: member.id, ver: member.token_ver, scope: planId });
  return `${baseUrl(env, origin)}/#k=${tok}&p=${planId}`;
}
export const miniAppUrl = (env, origin, planId) => `${baseUrl(env, origin)}/?tg=1&p=${planId}`;

/**
 * Open target of a notice: the Mini App when the member uses the bot (full access, no token in
 * Telegram). Otherwise (the admin's fallback chat TG_CHAT_ID, or ntfy) a web link with the
 * member's own *full* access, so the plan page has a way back to the overview. That chat is the
 * admin's own; anyone a notice is forwarded to would get that access (connecting Telegram avoids it).
 */
export async function openTarget(env, origin, member, planId) {
  if (member.tg_chat_id && member.tg_dm && (env.NOTIFIER || 'telegram') === 'telegram') {
    return { webAppUrl: miniAppUrl(env, origin, planId) };
  }
  const tok = await signToken(env.TOKEN_SECRET, { memberId: member.id, ver: member.token_ver, scope: '*' });
  return { url: `${baseUrl(env, origin)}/#k=${tok}&p=${planId}` };
}

/**
 * Her suggestions, one line ("💡 Sam ehdotti: la 6.12. klo 18.00") or a short list:
 * "💡 Sam ehdotti:" then "• …" per item. Times formatted, options with their place.
 */
function suggestionLines(t, lang, name, a) {
  const items = [
    ...suggestedTimes(a).map((o) => escHtml(fmtSlot(t, lang, o))),
    ...ownOptions(a).map((o) => escHtml(o.label) + (o.place ? ` · 📍 ${escHtml(o.place)}` : '')),
  ];
  if (!items.length) return [];
  const head = `💡 ${t('n.suggested', { name: escHtml(name) })}:`;
  return items.length === 1 ? [`${head} ${items[0]}`] : [head, ...items.map((x) => `• ${x}`)];
}

/** name: who answered (for "Sam ehdotti"). */
export function answerSummary(t, lang, body, answers, name = '') {
  const lines = [];
  if (isInvite(body)) {
    // Invite: her button with its tag icon (the tag must be visible in my notices).
    const r = chosenReply(body, answers);
    lines.push(r ? `${ICON[r.tag]} ${escHtml(r.label)}` : '▫️');
    const a = answers?.[body.questions[0]?.id];
    lines.push(...suggestionLines(t, lang, name, a));
    if (a?.other) lines.push(`<i>${t('n.note')}:</i> ${escHtml(a.other)}`); // the note to her suggestions
    return lines.join('\n');
  }
  for (const q of body.questions) {
    if (!q.options.length && !q.allowOther) continue;
    const a = answers?.[q.id];
    const label = escHtml(questionLabel(t, q));
    if (q.kind === 'time') {
      lines.push(`<b>${label}</b>`);
      for (const o of q.options) lines.push(`${ICON[a?.slots?.[o.id]] || '▫️'} ${escHtml(fmtSlot(t, lang, o))}`);
    } else {
      const sel = (a?.sel || []).map((id) => q.options.find((o) => o.id === id)?.label).filter(Boolean);
      lines.push(`<b>${label}</b>: ${sel.length ? escHtml(sel.join(', ')) : '–'}`);
    }
    lines.push(...suggestionLines(t, lang, name, a));
    // time question: the note to her suggestions; choice question: older free text
    if (a?.other) lines.push(`<i>${t(q.kind === 'time' ? 'n.note' : 'n.own')}:</i> ${escHtml(a.other)}`);
  }
  return lines.join('\n');
}

function finish(t, html, title, target) {
  return { html, text: plain(html), title, button: t('n.open'), ...target };
}

/** kind: 'sent' (first Send) | 'resent' (repeat Send) | 'updated' (edits after Send, delayed) */
export async function responseNotice(env, origin, { kind, plan, body, recipient, responder, answers }) {
  const lang = memberLang(env, recipient);
  const t = tFor(lang);
  const head = t({ sent: 'n.sent', resent: 'n.resent', updated: 'n.updated' }[kind], { name: escHtml(responder.name), title: escHtml(plan.title) });
  const html = `<b>${head}</b>\n\n${answerSummary(t, lang, body, answers, responder.name)}`;
  return finish(t, html, plain(head), await openTarget(env, origin, recipient, plan.id));
}

/** Invite auto-confirmed by her yes-tagged button: one combined notice instead of "vastasi" + lock-in. */
export async function autoConfirmedNotice(env, origin, { plan, recipient, responder, reply }) {
  const lang = memberLang(env, recipient);
  const t = tFor(lang);
  const c = typeof plan.confirmed === 'string' ? JSON.parse(plan.confirmed) : plan.confirmed;
  const head = t('n.autoConfirmed', { title: escHtml(plan.title) });
  const html = [
    `<b>${head}</b>`,
    t('n.autoConfirmedBy', { name: escHtml(responder.name), answer: `${ICON[reply.tag]} ${escHtml(reply.label)}` }),
    `🗓 ${escHtml(fmtSlot(t, lang, c))}`,
  ].join('\n');
  return finish(t, html, plain(head), await openTarget(env, origin, recipient, plan.id));
}

export async function reminderNotice(env, origin, { plan, recipient, responderName }) {
  const t = tFor(memberLang(env, recipient));
  const head = t('n.reminder', { title: escHtml(plan.title), name: escHtml(responderName) });
  return finish(t, `<b>${head}</b>`, plain(head), await openTarget(env, origin, recipient, plan.id));
}

/** "Sam connected Telegram" + how many ready drafts are waiting to be sent. */
export function telegramLinkedNotice(env, origin, { recipient, linkedName, readyCount }) {
  const t = tFor(memberLang(env, recipient));
  const head = t('n.tgLinked', { name: escHtml(linkedName) });
  const sub = readyCount ? t('n.tgLinkedReady', { n: readyCount }) : t('n.tgLinkedNone');
  const target = recipient.tg_chat_id && recipient.tg_dm
    ? { webAppUrl: `${baseUrl(env, origin)}/?tg=1` }
    : { url: `${baseUrl(env, origin)}/` }; // no token: the browser uses the link it already stored
  return { html: `<b>${head}</b>\n${escHtml(sub)}`, text: `${plain(head)}\n${sub}`, title: plain(head), button: t('n.openApp'), ...target };
}
