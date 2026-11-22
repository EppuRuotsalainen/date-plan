// Telegram webhook: /start <invite>, /start, /stop, and inline-button callbacks.
// Every request must carry X-Telegram-Bot-Api-Secret-Token (set via scripts/set-webhook.mjs).
import { json, readJson, HttpError } from '../http.js';
import { safeEqual, sha256Hex } from '../token.js';
import { rateLimit } from '../auth.js';
import { tFor } from '../i18n.js';
import * as db from '../db.js';
import { tg } from './api.js';
import { applyAnswers } from '../plans.js';
import { notify } from '../notify/index.js';
import { telegramLinkedNotice } from '../messages.js';
import { VOTE, quickSlot, planDmText, planKeyboard, openButton, sendIcs, sendHtml, setMenuButton } from './bot.js';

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
    if (!(e instanceof HttpError)) console.error('webhook', e?.stack || e);
  }
  return json({ ok: true });
}

const pickLang = (member, from, env) => {
  if (member?.lang) return member.lang;
  const lc = (from?.language_code || '').toLowerCase();
  return lc.startsWith('en') ? 'en' : lc.startsWith('fi') ? 'fi' : env.DEFAULT_LANG || 'fi';
};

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
  if (cmd !== '/start' && cmd !== '/stop' && cmd !== '/help') return; // stay quiet for anything else
  const chatId = msg.chat.id;
  const { me } = await whoIs(env, msg.from.id);
  const t = tFor(pickLang(me, msg.from, env));
  const reply = (s, markup) => sendHtml(env, chatId, s, markup);
  const appKb = (tt) => ({ inline_keyboard: [[openButton(tt, env, origin, null)]] });

  if (cmd === '/start' && arg) {
    if (!/^[A-Za-z0-9_-]{16,64}$/.test(arg)) return reply(t('tg.inviteInvalid'));
    const memberId = await db.useInvite(env.DB, await sha256Hex(arg), Date.now());
    if (!memberId) return reply(t('tg.inviteInvalid'));
    await db.linkTelegram(env.DB, memberId, msg.from.id, chatId, Date.now());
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
    return reply(t2('tg.welcome', { name: linked.name.replace(/[<>&]/g, '') }), appKb(t2));
  }
  if (!me) return cmd === '/start' ? reply(t('tg.private')) : undefined;
  if (cmd === '/start') { await db.setDm(env.DB, me.id, true); await setMenuButton(env, origin, chatId, t); return reply(t('tg.resumed'), appKb(t)); }
  if (cmd === '/stop') { await db.setDm(env.DB, me.id, false); return reply(t('tg.stopped')); }
  return reply(t('tg.help'), appKb(t));
}

async function onCallback(env, cq, origin, exec) {
  const ack = (text) => tg(env, 'answerCallbackQuery', { callback_query_id: cq.id, text });
  const m = /^(v|ics):([A-Za-z0-9]{12})(?::([ymn]))?$/.exec(cq.data || '');
  if (!m) return ack();
  const { me, members } = await whoIs(env, cq.from.id);
  if (!me) return ack(tFor(pickLang(null, cq.from, env))('tg.private'));
  const plan = await db.getPlan(env.DB, m[2]);
  if (!plan || plan.pair_id !== me.pair_id || plan.state === 'draft') return ack(tFor(pickLang(me, cq.from, env))('err.not_found'));
  const t = tFor(plan.lang);
  const body = JSON.parse(plan.body);

  if (m[1] === 'ics') {
    if (plan.state !== 'confirmed') return ack(t('tg.locked'));
    const partner = members.find((x) => x.id !== me.id);
    await sendIcs(env, cq.message?.chat?.id || me.tg_chat_id, t, plan, partner?.name, me.tz || env.TZ);
    return ack();
  }

  // inline yes / maybe / no
  const quick = quickSlot(body);
  if (!m[3] || !quick || plan.creator_id === me.id) return ack();
  if (plan.state !== 'open') return ack(t('tg.locked'));
  const vote = VOTE[m[3]];
  const cur = (await db.getResponses(env.DB, plan.id)).find((r) => r.member_id === me.id);
  const prev = cur ? JSON.parse(cur.answers) : {};
  const alreadySent = cur && (cur.status === 'final' || cur.status === 'updated');
  const answers = { ...prev, [quick.q.id]: { ...(prev[quick.q.id] || {}), slots: { [quick.slot.id]: vote } } };
  // First tap counts as Send (final + notify now); later taps are edits ("updated", one delayed notice).
  await applyAnswers(env, origin, exec, { plan, body, me, members, answers, sending: !alreadySent });

  if (cq.message) {
    const creator = members.find((x) => x.id === plan.creator_id);
    await tg(env, 'editMessageText', {
      chat_id: cq.message.chat.id, message_id: cq.message.message_id, parse_mode: 'HTML',
      text: planDmText(t, plan, body, creator?.name || '', vote),
      link_preview_options: { is_disabled: true },
      reply_markup: planKeyboard(t, env, origin, plan, body, vote),
    });
  }
  return ack(t('tg.saved'));
}
