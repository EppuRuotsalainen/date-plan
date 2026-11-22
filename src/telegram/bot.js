// Telegram message building blocks shared by the webhook, hooks and routes.
import { tg, tgUpload } from './api.js';
import { escHtml, baseUrl, miniAppUrl } from '../messages.js';
import { fmtSlot } from '../../public/js/shared/fmt.js';
import { buildIcs } from '../../public/js/shared/ics.js';
import { answerableQuestions } from '../../public/js/shared/plan.js';

let cachedUsername = null;
/** Bot username: the BOT_USERNAME var, else looked up once via getMe (so staging needs no config edit). */
export async function botUsername(env) {
  if (env.BOT_USERNAME) return env.BOT_USERNAME;
  if (!cachedUsername && env.TG_BOT_TOKEN) cachedUsername = (await tg(env, 'getMe', {}))?.result?.username || null;
  return cachedUsername;
}

export const canDm = (env, m) => !!(m?.tg_chat_id && m.tg_dm && env.TG_BOT_TOKEN);

export const VOTE = { y: 'yes', m: 'maybe', n: 'no' };
const EMO = { yes: '✅', maybe: '❔', no: '❌' };

/**
 * Plans that can be answered with inline buttons in the chat:
 * exactly one answerable question, a time question with a single slot ("Free Friday 18:00?").
 * Everything else opens the Mini App.
 */
export function quickSlot(body) {
  const qs = answerableQuestions(body);
  if (qs.length !== 1 || qs[0].kind !== 'time' || qs[0].options.length !== 1) return null;
  return { q: qs[0], slot: qs[0].options[0] };
}

export function planDmText(t, plan, body, creatorName, current) {
  const lang = t.lang;
  const lines = [t('tg.newPlan', { name: escHtml(creatorName) }), `<b>${escHtml(plan.title)}</b>`];
  if (body.note) lines.push('', escHtml(body.note));
  const quick = quickSlot(body);
  if (quick) {
    const s = quick.slot;
    lines.push('', `🗓 ${escHtml(fmtSlot(t, lang, s))}${s.place ? ` · 📍 ${escHtml(s.place)}` : ''}`);
  }
  if (body.answerBy) lines.push('', t('tg.answerBy', { date: escHtml(fmtSlot(t, lang, { date: body.answerBy })) }));
  if (current) lines.push('', t('tg.yourAnswer', { answer: `${EMO[current]} ${t('a.' + current)}` }));
  return lines.join('\n');
}

export const openButton = (t, env, origin, planId) =>
  ({ text: t('n.open'), web_app: { url: planId ? miniAppUrl(env, origin, planId) : `${baseUrl(env, origin)}/?tg=1` } });

export function planKeyboard(t, env, origin, plan, body, current, { answerable = true } = {}) {
  const rows = [];
  if (answerable && quickSlot(body)) {
    rows.push(Object.entries(VOTE).map(([k, v]) => ({
      text: `${current === v ? '● ' : ''}${EMO[v]} ${t('a.' + v)}`,
      callback_data: `v:${plan.id}:${k}`,
    })));
  }
  rows.push([openButton(t, env, origin, plan.id)]);
  return { inline_keyboard: rows };
}

/**
 * Lock-in / reschedule / cancel DM. Heading is always the plan title; the status and the
 * activity each get their own line. 🍻 marks the first lock-in only.
 */
export function dateDmText(t, plan, kind) {
  const c = plan.confirmed ? (typeof plan.confirmed === 'string' ? JSON.parse(plan.confirmed) : plan.confirmed) : null;
  const lines = [`${kind === 'confirmed' ? '🍻 ' : ''}<b>${escHtml(plan.title)}</b>`, t('tg.' + kind)];
  if (c) {
    lines.push('');
    if (c.activity) lines.push(t('tg.activity', { activity: escHtml(c.activity) }));
    lines.push(`🗓 ${escHtml(fmtSlot(t, t.lang, c, { long: true }))}`);
    if (kind !== 'cancelled') {
      if (c.place) lines.push(`📍 ${escHtml(c.place)}`);
      if (c.link) lines.push(`🔗 ${escHtml(c.link)}`);
      for (const n of [c.note, c.slotNote, c.activityNote]) if (n) lines.push(`📝 ${escHtml(n)}`);
    }
  }
  return lines.join('\n');
}

export function dateKeyboard(t, env, origin, plan) {
  const rows = [];
  if (plan.state === 'confirmed') rows.push([{ text: t('tg.addToCal'), callback_data: `ics:${plan.id}` }]);
  rows.push([openButton(t, env, origin, plan.id)]);
  return { inline_keyboard: rows };
}

/** Send the .ics as a document; tapping it in Telegram opens the calendar import. */
export function sendIcs(env, chatId, t, plan, partnerName, tz) {
  const confirmed = typeof plan.confirmed === 'string' ? JSON.parse(plan.confirmed) : plan.confirmed;
  const ics = buildIcs({ t, planId: plan.id, confirmed, seq: plan.confirm_seq ?? plan.confirmSeq, tz, partnerName });
  return tgUpload(env, 'sendDocument', { chat_id: String(chatId), caption: t('tg.icsCaption') }, 'document', `${t('ics.file')}.ics`, ics, 'text/calendar');
}

/** Per-chat menu button that opens the Mini App, labelled in the member's language ("Avaa" / "Open"). */
export const setMenuButton = (env, origin, chatId, t) =>
  tg(env, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: t('tg.menu'), web_app: { url: `${baseUrl(env, origin)}/?tg=1` } } });

export const sendHtml = (env, chatId, text, replyMarkup) =>
  tg(env, 'sendMessage', { chat_id: chatId, text, parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: replyMarkup });
