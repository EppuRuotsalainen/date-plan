// Outcome of a Telegram message to a member: log it, and if Telegram says the member blocked the
// bot, turn their messages off (tg_dm = 0, tg_blocked_at) so the app offers the web link instead.
import * as db from '../db.js';
import { log, tgReason } from '../log.js';

export async function afterSend(env, member, data, { plan = null, kind }) {
  const reason = tgReason(data);
  log('dm', { kind, plan, member: member.id, ok: !reason, reason });
  if (reason === 'blocked') {
    await db.markTgBlocked(env.DB, member.id, Date.now());
    log('tg_blocked', { member: member.id });
  }
  return { ok: !reason, reason };
}
