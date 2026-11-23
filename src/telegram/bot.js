// Telegram message building blocks shared by the webhook, hooks and routes.
import { tg, tgUpload } from './api.js';
import { escHtml, baseUrl, miniAppUrl } from '../messages.js';
import { fmtSlot } from '../../public/js/shared/fmt.js';
import { buildIcs, icsFileName } from '../../public/js/shared/ics.js';
import { icsUrl, calPageUrl } from '../ics.js';
import { richTelegram, fitTelegramHtml } from '../../public/js/shared/richtext.js';
import { answerableQuestions, inviteParts, slotPlace, slotLink } from '../../public/js/shared/plan.js';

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

/**
 * New-plan DM. current: her answer — a yes/maybe/no value (one-time plan) or a reply id (invite).
 * Invite layout: title, description, 📍 place, 🔗 link, 🗓 time, then one button per answer.
 */
export function planDmText(t, plan, body, creatorName, current) {
  const lang = t.lang;
  const lines = [t('tg.newPlan', { name: escHtml(creatorName) }), `<b>${escHtml(plan.title)}</b>`];
  if (body.note) lines.push('', richTelegram(body.note));
  const inv = inviteParts(body);
  if (inv) {
    const s = inv.slot;
    const place = slotPlace(body, s), link = slotLink(body, s);
    lines.push('');
    if (place) lines.push(`📍 ${escHtml(place)}`);
    if (link) lines.push(`🔗 ${escHtml(link)}`);
    lines.push(`🗓 ${escHtml(fmtSlot(t, lang, s))}`);
    if (body.answerBy) lines.push('', t('tg.answerBy', { date: escHtml(fmtSlot(t, lang, { date: body.answerBy })) }));
    const r = current && inv.replies.find((x) => x.id === current);
    if (r) lines.push('', t('tg.yourAnswer', { answer: escHtml(r.label) })); // full label, even if the button is cut off
    return lines.join('\n');
  }
  const quick = quickSlot(body);
  if (quick) {
    const s = quick.slot;
    const place = slotPlace(body, s);
    lines.push('', `🗓 ${escHtml(fmtSlot(t, lang, s))}${place ? ` · 📍 ${escHtml(place)}` : ''}`);
    const link = slotLink(body, s);
    if (link) lines.push(`🔗 ${escHtml(link)}`);
  } else if (body.place || body.link) {
    // several times: the shared place / link once
    lines.push('');
    if (body.place) lines.push(`📍 ${escHtml(body.place)}`);
    if (body.link) lines.push(`🔗 ${escHtml(body.link)}`);
  }
  if (body.answerBy) lines.push('', t('tg.answerBy', { date: escHtml(fmtSlot(t, lang, { date: body.answerBy })) }));
  if (current) lines.push('', t('tg.yourAnswer', { answer: `${EMO[current]} ${t('a.' + current)}` }));
  return lines.join('\n');
}

export const openButton = (t, env, origin, planId) =>
  ({ text: t('n.open'), web_app: { url: planId ? miniAppUrl(env, origin, planId) : `${baseUrl(env, origin)}/?tg=1` } });

export function planKeyboard(t, env, origin, plan, body, current, { answerable = true } = {}) {
  const rows = [];
  const inv = inviteParts(body);
  if (answerable && inv) {
    // One full-width row per answer; no tag emoji (it would eat button width). ● marks her pick.
    for (const r of inv.replies) rows.push([{ text: `${current === r.id ? '● ' : ''}${r.label}`, callback_data: `r:${plan.id}:${r.id}` }]);
  } else if (answerable && quickSlot(body)) {
    rows.push(Object.entries(VOTE).map(([k, v]) => ({
      text: `${current === v ? '● ' : ''}${EMO[v]} ${t('a.' + v)}`,
      callback_data: `v:${plan.id}:${k}`,
    })));
  }
  // an invite that allows another time: straight to "Joku muu aika?" in the Mini App
  if (answerable && inv?.q.allowOther) rows.push([{ text: t('tg.suggestTime'), web_app: { url: `${miniAppUrl(env, origin, plan.id)}&s=suggest` } }]);
  rows.push([openButton(t, env, origin, plan.id)]);
  return { inline_keyboard: rows };
}

/**
 * Lock-in / reschedule / cancel DM: status line ("🍻 Sovittu!", "Uusi aika:", "Peruttu:"),
 * then the plan title in bold, then the activity and details on their own lines.
 */
export function dateDmText(t, plan, kind) {
  const c = plan.confirmed ? (typeof plan.confirmed === 'string' ? JSON.parse(plan.confirmed) : plan.confirmed) : null;
  const lines = [t('tg.' + kind), `<b>${escHtml(plan.title)}</b>`];
  if (c) {
    lines.push('');
    if (c.activity) lines.push(t('tg.activity', { activity: escHtml(c.activity) }));
    lines.push(`🗓 ${escHtml(fmtSlot(t, t.lang, c, { long: true }))}`);
    if (kind !== 'cancelled') {
      if (c.place) lines.push(`📍 ${escHtml(c.place)}`);
      if (c.link) lines.push(`🔗 ${escHtml(c.link)}`);
      for (const n of [c.note, c.slotNote, c.activityNote]) if (n) lines.push(`📝 ${richTelegram(n)}`);
    }
  }
  return lines.join('\n');
}

/**
 * "Lisää kalenteriin": a URL button to the recipient's (answerer's) calendar file (/ics/<token>.ics), so the
 * phone opens its own add-event prompt. Telegram only takes https URL buttons: without an https
 * APP_URL (local dev) it falls back to the old callback, which sends the .ics as a file.
 */
export async function dateKeyboard(t, env, origin, plan, member) {
  const rows = [];
  if (plan.state === 'confirmed') {
    rows.push([/^https:\/\//.test(baseUrl(env, origin))
      ? { text: t('tg.addToCal'), url: calPageUrl(await icsUrl(env, origin, plan, 'a', member), plan.lang, await botUsername(env)) } // via the /cal landing page
      : { text: t('tg.addToCal'), callback_data: `ics:${plan.id}` }]);
  } else if (plan.state === 'cancelled' && /^https:\/\//.test(baseUrl(env, origin))) {
    // "Poista kalenterista": the same calendar file now cancels the event (STATUS:CANCELLED, higher SEQUENCE)
    rows.push([{ text: t('tg.removeFromCal'), url: calPageUrl(await icsUrl(env, origin, plan, 'a', member), plan.lang, await botUsername(env)) }]);
  }
  rows.push([openButton(t, env, origin, plan.id)]);
  return { inline_keyboard: rows };
}

/** Send the .ics as a document; tapping it in Telegram opens the calendar import. */
export function sendIcs(env, chatId, t, plan, partnerName, tz) {
  const confirmed = typeof plan.confirmed === 'string' ? JSON.parse(plan.confirmed) : plan.confirmed;
  const ics = buildIcs({ t, planId: plan.id, title: plan.title, confirmed, seq: plan.confirm_seq ?? plan.confirmSeq, tz, partnerName });
  return tgUpload(env, 'sendDocument', { chat_id: String(chatId), caption: t('tg.icsCaption') }, 'document', icsFileName(t, plan.title), ics, 'text/calendar');
}

/** The bot's commands, in the member's language (/asetukset in Finnish, /settings in English; both work). */
export const botCommands = (t) => ['start', 'stop', t.lang === 'en' ? 'settings' : 'asetukset', 'help']
  .map((c) => ({ command: c, description: t('tg.cmd.' + (c === 'asetukset' ? 'settings' : c)) }));

/**
 * Per chat, in the member's language: the menu button that opens the Mini App ("Avaa" / "Open")
 * and the command menu. Set when Telegram is linked, on /start and when the language changes.
 */
export async function setMenuButton(env, origin, chatId, t) {
  await tg(env, 'setChatMenuButton', { chat_id: chatId, menu_button: { type: 'web_app', text: t('tg.menu'), web_app: { url: `${baseUrl(env, origin)}/?tg=1` } } });
  return tg(env, 'setMyCommands', { scope: { type: 'chat', chat_id: chatId }, commands: botCommands(t) });
}

/** "⚙ Asetukset" in the Mini App, open at the reminders (reminder messages, /asetukset). */
export const settingsUrl = (env, origin, planId = null) => `${baseUrl(env, origin)}/?tg=1${planId ? `&p=${planId}` : ''}&s=settings`;

export const sendHtml = (env, chatId, text, replyMarkup) =>
  tg(env, 'sendMessage', { chat_id: chatId, text: fitTelegramHtml(text), parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: replyMarkup });
