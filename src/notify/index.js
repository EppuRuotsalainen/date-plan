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

/** Telegram chat for a member: their linked DM, else (admin only) the TG_CHAT_ID secret. */
export function chatFor(env, member) {
  if (member.tg_chat_id && member.tg_dm) return member.tg_chat_id;
  if (member.is_admin && env.TG_CHAT_ID) return env.TG_CHAT_ID;
  return null;
}

export async function notify(env, member, msg) {
  try {
    if ((env.NOTIFIER || 'telegram') === 'ntfy') {
      if (!member.is_admin) return null;
      return await ntfy.send(env, msg);
    }
    const chatId = chatFor(env, member);
    if (!chatId || !env.TG_BOT_TOKEN) {
      console.log(`notify: no channel for member ${member.id}`);
      return null;
    }
    return await telegram.sendNotice(env, chatId, msg);
  } catch (e) {
    console.error('notify failed', e?.message);
    return null;
  }
}
