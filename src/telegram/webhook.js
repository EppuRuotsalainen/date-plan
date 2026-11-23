// Telegram webhook: /start <invite>, /start, /stop, /asetukset (/settings), /help, and inline-button callbacks.
// Every request must carry X-Telegram-Bot-Api-Secret-Token (set via scripts/set-webhook.mjs).
import { json, readJson, HttpError } from '../http.js';
import { safeEqual, sha256Hex } from '../token.js';
import { rateLimit } from '../auth.js';
import { log, logError } from '../log.js';
import { tFor } from '../i18n.js';
import * as db from '../db.js';
import { tg } from './api.js';
import { applyAnswers } from '../plans.js';
import { notify } from '../notify/index.js';
import { telegramLinkedNotice } from '../messages.js';
import { inviteParts } from '../../public/js/shared/plan.js';
import { fitTelegramHtml } from '../../public/js/shared/richtext.js';
import { VOTE, quickSlot, planDmText, planKeyboard, openButton, sendIcs, sendHtml, setMenuButton, settingsUrl } from './bot.js';
import { track } from './sync.js';

const te = new TextEncoder();

export function webhookSecretOk(req, env) {
  const given = req.headers.get('x-telegram-bot-api-secret-token') || '';
  const expected = env.TG_WEBHOOK_SECRET || '';
  return expected.length >= 16 && safeEqual(te.encode(given), te.encode(expected));
}

export async function handleWebhook(req, env, exec, url) {
  if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  if (!webhookSecretOk(req, env)) return json({ error: 'unauthorized' }, 401);
  let update;
  try { update = await readJson(req, 64 * 1024); } catch { return json({ ok: true }); }
  try {
    await handleUpdate(env, update, url.origin, exec);
  } catch (e) {
    // Always 200: Telegram would otherwise retry the same update over and over.
    if (!(e instanceof HttpError)) logError('webhook', e);
  }
  return json({ ok: true });
}

// Language = the member's choice in the app, else DEFAULT_LANG. Telegram's language_code is ignored.
const pickLang = (member, from, env) => member?.lang || env.DEFAULT_LANG || 'fi';

async function whoIs(env, userId) {
  const members = await db.pairMembersByTg(env.DB, userId);
  return { members, me: members.find((m) => m.tg_user_id === userId) || null };
}

async function handleUpdate(env, u, origin, exec) {
  const from = u.message?.from || u.callback_query?.from;
  if (!from || !Number.isSafeInteger(from.id) || from.is_bot) return;
  // Cheap per-user limit before any DB access (binding only).
  try { await rateLimit(env, 'RL_MEMBER', 'tgw:' + from.id, { allowD1: false }); } catch { return; }

  if (u.message?.text && u.message.chat?.type === 'private') return onMessage(env, u.message, origin, exec);
  if (u.callback_query) return onCallback(env, u.callback_query, origin, exec);
}

async function onMessage(env, msg, origin, exec) {
  const text = msg.text.trim();
  const [cmdRaw, arg] = text.split(/\s+/, 2);
  const cmd = cmdRaw.split('@')[0].toLowerCase();
  const isCmd = ['/start', '/stop', '/help', '/asetukset', '/settings'].includes(cmd);
  const chatId = msg.chat.id;
  const { me } = await whoIs(env, msg.from.id);
  log('tg_message', { member: me?.id || 'stranger', cmd: isCmd ? cmd : 'text', code: !!arg });
  if (!isCmd && me) return; // members: stay quiet for anything that isn't a command
  const t = tFor(pickLang(me, msg.from, env));
  const reply = (s, markup) => sendHtml(env, chatId, s, markup);
  const appKb = (tt) => ({ inline_keyboard: [[openButton(tt, env, origin, null)]] });

  if (cmd === '/start' && arg) {
    const memberId = /^[A-Za-z0-9_-]{16,64}$/.test(arg) ? await db.useInvite(env.DB, await sha256Hex(arg), Date.now()) : null;
    if (!memberId) return me ? reply(t('tg.inviteInvalid')) : strangerReply(env, chatId, msg.from.id);
    await db.linkTelegram(env.DB, memberId, msg.from.id, chatId, Date.now());
    log('tg_linked', { member: memberId });
    const pair = await db.pairMembersById(env.DB, memberId);
    const linked = pair.find((m) => m.id === memberId);
    const t2 = tFor(pickLang(linked, msg.from, env));
    await setMenuButton(env, origin, chatId, t2);
    // Tell the other member(s) – "time to send" – with the number of ready drafts they have.
    for (const other of pair.filter((m) => m.id !== memberId)) {
      exec.waitUntil((async () => {
        const readyCount = await db.countReadyDrafts(env.DB, other.pair_id, other.id);
        await notify(env, other, telegramLinkedNotice(env, origin, { recipient: other, linkedName: linked.name, readyCount }));
      })());
    }
    return reply(welcomeText(t2, linked, pair), appKb(t2));
  }
  if (!me) return strangerReply(env, chatId, msg.from.id);
  if (cmd === '/start') { await db.setDm(env.DB, me.id, true); await setMenuButton(env, origin, chatId, t); return reply(t('tg.resumed'), appKb(t)); }
  if (cmd === '/stop') { await db.setDm(env.DB, me.id, false); return reply(t('tg.stopped')); }
  if (cmd === '/asetukset' || cmd === '/settings') {
    return reply(t('tg.settings'), { inline_keyboard: [[{ text: t('tg.openSettings'), web_app: { url: settingsUrl(env, origin) } }]] });
  }
  return reply(t('tg.help'), appKb(t));
}

/** Short welcome after linking: who sends plans here (the proposer's name, nominative). */
function welcomeText(t, linked, pair) {
  const clean = (n) => String(n || '').replace(/[<>&]/g, '');
  const creator = pair.find((m) => m.can_propose && m.id !== linked.id);
  return creator
    ? t('tg.welcome', { name: clean(linked.name), creator: clean(creator.name) })
    : t('tg.welcomeCreator', { name: clean(linked.name) }); // the proposer linking their own Telegram
}

/**
 * Anyone who isn't a member gets one short, neutral reply (no buttons, nothing about members or
 * plans, nobody notified), at most a few times a minute per Telegram user.
 */
async function strangerReply(env, chatId, fromId) {
  try { await rateLimit(env, 'RL_TG_STRANGER', 'tgs:' + fromId, { allowD1: false }); } catch { return; }
  return sendHtml(env, chatId, tFor(env.DEFAULT_LANG || 'fi')('tg.private'));
}

async function onCallback(env, cq, origin, exec) {
  const ack = (text) => tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text });
  // v:<plan>:<y|m|n> one-time plan vote · r:<plan>:<replyId> invite button · ics:<plan>
  const m = /^(v|r|ics):([A-Za-z0-9]{12})(?::([A-Za-z0-9]{1,12}))?$/.exec(cq.data || '');
  if (!m) return ack();
  const { me, members } = await whoIs(env, cq.from.id);
  log('tg_tap', { member: me?.id || 'stranger', action: m[1], plan: me ? m[2] : null });
  if (!me) return ack(tFor(env.DEFAULT_LANG || 'fi')('tg.private')); // the neutral reply, as a popup
  const plan = await db.getPlan(env.DB, m[2]);
  // Lazy clean-up of any message, also ones from before messages were tracked: a tap on a deleted
  // plan removes all its buttons, a tap on a finished one its answer buttons ("Avaa" stays).
  const msgRef = cq.message ? { chat_id: cq.message.chat.id, message_id: cq.message.message_id } : null;
  if (!plan || plan.pair_id !== me.pair_id || plan.state === 'draft' || plan.state === 'deleted') {
    if (msgRef) {
      await tg(env, 'editMessageReplyMarkup', { ...msgRef, reply_markup: { inline_keyboard: [] } });
      await db.forgetTgMessages(env.DB, [msgRef]);
    }
    return ack(tFor(pickLang(me, cq.from, env))('err.not_found'));
  }
  const t = tFor(plan.lang);
  const body = JSON.parse(plan.body);
  const finished = async () => {
    if (msgRef) await tg(env, 'editMessageReplyMarkup', { ...msgRef, reply_markup: planKeyboard(t, env, origin, plan, body, null, { answerable: false }) });
    return ack(t('tg.locked'));
  };

  if (m[1] === 'ics') {
    if (plan.state !== 'confirmed') return ack(t('tg.locked'));
    const partner = members.find((x) => x.id !== me.id);
    const chatId = cq.message?.chat?.id || me.tg_chat_id;
    const r = await sendIcs(env, chatId, t, plan, partner?.name, me.tz || env.TZ);
    await track(env, r, { chatId, planId: plan.id, memberId: me.id, kind: 'ics', seq: plan.confirm_seq });
    return ack();
  }

  if (plan.creator_id === me.id || !m[3]) return ack();
  const cur = (await db.getResponses(env.DB, plan.id)).find((r) => r.member_id === me.id);
  const prev = cur ? JSON.parse(cur.answers) : {};
  const alreadySent = cur && (cur.status === 'final' || cur.status === 'updated');
  let answers, current;
  if (m[1] === 'r') {
    // invite button: her answer = the reply id; the server derives the slot tag
    const inv = inviteParts(body);
    if (!inv || !inv.replies.some((r) => r.id === m[3])) return ack();
    if (plan.state !== 'open') return finished();
    answers = { ...prev, [inv.q.id]: { ...(prev[inv.q.id] || {}), reply: m[3] } };
    current = m[3];
  } else {
    // inline yes / maybe / no on a one-time plan
    const quick = quickSlot(body);
    if (!quick || !VOTE[m[3]] || inviteParts(body)) return ack();
    if (plan.state !== 'open') return finished();
    current = VOTE[m[3]];
    answers = { ...prev, [quick.q.id]: { ...(prev[quick.q.id] || {}), slots: { [quick.slot.id]: current } } };
  }
  // First tap counts as Send (final + notify now); later taps are edits ("updated", one delayed notice).
  const r = await applyAnswers(env, origin, exec, { plan, body, me, members, answers, sending: !alreadySent });

  if (cq.message && !r.confirmed) { // auto-confirmed: this plan DM is cleaned up with the lock-in (sync.js)
    const creator = members.find((x) => x.id === plan.creator_id);
    await tg(env, 'editMessageText', {
      chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
      text: fitTelegramHtml(planDmText(t, plan, body, creator?.name || '', current)),
      link_preview_options: { is_disabled: true },
      reply_markup: planKeyboard(t, env, origin, plan, body, current),
    });
  }
  return ack(t('tg.saved'));
}
