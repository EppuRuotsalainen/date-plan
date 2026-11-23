// The notifier interface. Everything that wants to tell a member something calls notify().
// Swapping channel = set NOTIFIER=ntfy (and the NTFY_TOPIC secret).
//
// msg = {
//   html:   string  Telegram-HTML body (bold/links), already escaped
//   text:   string  plain-text body (ntfy)
//   title?: string
//   url?:   string  link to open (https → button, otherwise appended to the text)
//   button?: string label for the url button
//   webAppUrl?: string  v1.5: open as Telegram Mini App instead of a browser link
//   extraButtons?: inline keyboard rows (v1.5)
// }
import * as telegram from './telegram.js';
import * as ntfy from './ntfy.js';
import { log, logError } from '../log.js';
import { afterSend } from '../telegram/deliver.js';
import { track, supersedeNotices } from '../telegram/sync.js';

/** Telegram chat for a member: their linked DM, else (admin only) the TG_CHAT_ID secret. */
export function chatFor(env, member) {
  if (member.tg_chat_id && member.tg_dm) return member.tg_chat_id;
  if (member.is_admin && env.TG_CHAT_ID) return env.TG_CHAT_ID;
  return null;
}

/** planId: a notice about a plan: recorded, and the member's older notices about it are cleaned (sync.js). */
export async function notify(env, member, msg, { planId = null } = {}) {
  try {
    if ((env.NOTIFIER || 'telegram') === 'ntfy') {
      if (!member.is_admin) return null;
      return await ntfy.send(env, msg);
    }
    const chatId = chatFor(env, member);
    if (!chatId || !env.TG_BOT_TOKEN) {
      log('notify', { member: member.id, ok: false, reason: 'no_channel' });
      return null;
    }
    const r = await telegram.sendNotice(env, chatId, msg);
    if (chatId === member.tg_chat_id) await afterSend(env, member, r, { kind: 'notice' }); // their own DM: blocked → off
    else log('notify', { member: member.id, ok: !!r?.ok, channel: 'admin_chat' });
    if (planId && r?.ok) { // "vastasi" → "päivitti" → "muutti": only the newest stays
      await track(env, r, { chatId, planId, memberId: member.id, kind: 'notice' });
      await supersedeNotices(env, planId, member.id, r.result.message_id);
    }
    return r;
  } catch (e) {
    logError('notify', e);
    return null;
  }
}
