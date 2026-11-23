// Keep the Telegram chats in sync with plan state.
//
// Every bot message is recorded per plan and member (tg_messages: plan DM, Sovittu / Uusi aika /
// Peruttu, .ics file, reminders, the creator's notices). When a plan changes, the messages that are
// out of date are deleted when Telegram allows it (bot messages under 48 h; DELETE_WINDOW_MS keeps
// a margin) and otherwise edited to a short neutral line without buttons. Telegram's limits:
// deleteMessage only for messages sent less than 48 hours ago; a bot's own messages in a private
// chat can be edited any time (a document's text via editMessageCaption).
//
// A blocked bot, a chat that's gone or no answer is logged and skipped, never retried: the rows are
// forgotten either way. Everything is member-neutral: who gets what follows from the plan's
// creator (creator / the other member), not from names.
import { tg } from './api.js';
import * as db from '../db.js';
import { tFor, memberLang } from '../i18n.js';
import { log, tgReason } from '../log.js';
import { planKeyboard } from './bot.js';

export const DELETE_WINDOW_MS = 47 * 3600e3;
const GONE = new Set(['blocked', 'forbidden', 'chat_not_found', 'no_response']);
const parse = (s, d = null) => { try { return s ? (typeof s === 'string' ? JSON.parse(s) : s) : d; } catch { return d; } };

/** Record a sent message (r: Telegram's reply to sendMessage / sendDocument). */
export async function track(env, r, { chatId, planId, memberId, kind, seq = 0, endsAt = null }) {
  const messageId = r?.ok && r.result?.message_id;
  if (messageId) await db.saveTgMessage(env.DB, { chatId, messageId, planId, memberId, kind, seq, endsAt });
}

/** Members by id for the rows' languages (one query per pair). */
async function membersOf(env, rows) {
  const out = new Map();
  for (const r of rows) {
    if (out.has(r.member_id)) continue;
    for (const m of await db.pairMembersById(env.DB, r.member_id)) out.set(m.id, m);
  }
  return out;
}

/**
 * Clean messages: per chat one deleteMessages for those young enough; the rest (and the young
 * ones, if the delete fails for another reason than a gone chat) edited to `line` (an i18n key, in
 * each member's language) with the buttons removed. The rows are forgotten afterwards.
 */
export async function clean(env, rows, line, { now = Date.now() } = {}) {
  if (!rows?.length) return;
  const members = await membersOf(env, rows);
  const byChat = new Map();
  for (const r of rows) { if (!byChat.has(r.chat_id)) byChat.set(r.chat_id, []); byChat.get(r.chat_id).push(r); }
  let deleted = 0, edited = 0, skipped = 0;
  for (const [chatId, list] of byChat) {
    const young = list.filter((r) => now - r.created_at < DELETE_WINDOW_MS);
    let toEdit = list.filter((r) => now - r.created_at >= DELETE_WINDOW_MS);
    if (young.length) {
      const d = await tg(env, 'deleteMessages', { chat_id: chatId, message_ids: young.map((r) => r.message_id) });
      if (d?.ok) deleted += young.length;
      else if (GONE.has(tgReason(d))) { skipped += list.length; continue; } // blocked / chat gone: skip this chat
      else toEdit = toEdit.concat(young); // e.g. "message can't be deleted": edit instead
    }
    for (const r of toEdit) {
      const t = tFor(memberLang(env, members.get(r.member_id) || { lang: null }));
      const base = { chat_id: chatId, message_id: r.message_id, reply_markup: { inline_keyboard: [] } };
      const e = r.kind === 'ics'
        ? await tg(env, 'editMessageCaption', { ...base, caption: t(line) })
        : await tg(env, 'editMessageText', { ...base, text: t(line) });
      if (e?.ok) edited++;
      else if (GONE.has(tgReason(e))) { skipped += toEdit.length - edited; break; }
    }
  }
  await db.forgetTgMessages(env.DB, rows);
  log('tg_sync', { line, deleted, edited, skipped });
}

/** Closed / expired plan: the plan DMs lose their answer buttons, "Avaa suunnitelma" stays. */
export async function finishPlanMessages(env, origin, plan) {
  const rows = await db.tgMessages(env.DB, plan.id, 'plan');
  if (!rows.length) return;
  const t = tFor(plan.lang);
  const body = parse(plan.body, {});
  for (const r of rows) {
    const e = await tg(env, 'editMessageReplyMarkup', {
      chat_id: r.chat_id, message_id: r.message_id,
      reply_markup: planKeyboard(t, env, origin, { ...plan, id: plan.id }, body, null, { answerable: false }),
    });
    if (!e?.ok && GONE.has(tgReason(e))) await db.forgetTgMessages(env.DB, [r]); // nothing to keep in sync there
  }
}

/** After a lock-in (seq = the new confirm_seq): the plan DMs go; on a reschedule also the older times and their reminders. */
export async function afterLockIn(env, plan, seq) {
  const rows = await db.tgMessages(env.DB, plan.id);
  await clean(env, rows.filter((r) => r.kind === 'plan'), 'tg.clean.settled');
  await clean(env, rows.filter((r) => (r.kind === 'date' || r.kind === 'ics') && r.seq < seq), 'tg.clean.replaced');
  await clean(env, rows.filter((r) => r.kind === 'reminder' && r.seq < seq), 'tg.clean.pastReminder');
}

/** After a cancel (seq = the cancel's confirm_seq): everything earlier goes, "Peruttu" and the creator's notices stay. */
export async function afterCancel(env, plan, seq) {
  const rows = await db.tgMessages(env.DB, plan.id);
  await clean(env, rows.filter((r) => r.kind !== 'notice' && !(r.kind === 'date' && r.seq >= seq)), 'tg.clean.cancelled');
}

/** A plan deleted: all its messages go (keep: rows to leave, e.g. the "Peruttu" just sent). */
export async function afterDelete(env, rows, keep = () => false) {
  await clean(env, rows.filter((r) => !keep(r)), 'tg.clean.deleted');
}

/** A newer notice to the same member about the same plan: the older ones go. */
export async function supersedeNotices(env, planId, memberId, newMessageId) {
  const rows = (await db.tgMessages(env.DB, planId, 'notice')).filter((r) => r.member_id === memberId && r.message_id !== newMessageId);
  await clean(env, rows, 'tg.clean.olderNotice');
}

/** The 2-minute cron: reminders whose plan has ended. Returns how many. */
export async function cleanEndedReminders(env, now = Date.now()) {
  const rows = await db.endedReminderMessages(env.DB, now);
  await clean(env, rows, 'tg.clean.pastReminder', { now });
  return rows.length;
}
