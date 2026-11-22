// Builds notification messages (Telegram HTML + plain text) in the recipient's language.
import { tFor, memberLang } from './i18n.js';
import { fmtSlot } from '../public/js/shared/fmt.js';
import { questionLabel } from '../public/js/shared/plan.js';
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

/** Open target: Mini App button when the member uses the bot (no token in Telegram), else web link. */
export async function openTarget(env, origin, member, planId) {
  if (member.tg_chat_id && member.tg_dm && (env.NOTIFIER || 'telegram') === 'telegram') {
    return { webAppUrl: miniAppUrl(env, origin, planId) };
  }
  return { url: await planLink(env, origin, member, planId) };
}

export function answerSummary(t, lang, body, answers) {
  const lines = [];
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
    if (a?.other) lines.push(`<i>${t('n.own')}:</i> ${escHtml(a.other)}`);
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
  const html = `<b>${head}</b>\n\n${answerSummary(t, lang, body, answers)}`;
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
