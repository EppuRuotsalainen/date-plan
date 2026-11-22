// v1.5 API routes: Telegram invites and "send the .ics to my chat" (Mini App calendar button).
import { HttpError, json, readJson } from '../http.js';
import { randomId, sha256Hex } from '../token.js';
import { tFor, memberLang } from '../i18n.js';
import { loadPlan } from '../plans.js';
import * as db from '../db.js';
import { sendIcs, botUsername } from './bot.js';

const INVITE_TTL_MS = 7 * 24 * 3600 * 1000;

/**
 * Admin: one-time deep link t.me/<bot>?start=<code>. Tapping Start links that member's Telegram.
 * Creating one revokes the member's earlier unused invites.
 */
export async function createInvite(ctx, req) {
  if (!ctx.me.is_admin || ctx.scope !== '*') throw new HttpError(403, 'forbidden');
  const username = ctx.env.TG_BOT_TOKEN ? await botUsername(ctx.env) : null;
  if (!username) throw new HttpError(409, 'bot_not_configured');
  const { memberId, replace } = await readJson(req, 512);
  const target = ctx.members.find((m) => m.id === memberId);
  if (!target) throw new HttpError(404, 'not_found');
  // Already connected: using a new invite would move the connection to another Telegram account,
  // so the client must confirm that explicitly.
  if (target.tg_user_id && replace !== true) throw new HttpError(409, 'already_linked');
  const code = randomId(32);
  const expiresAt = Date.now() + INVITE_TTL_MS;
  await db.insertInvite(ctx.env.DB, await sha256Hex(code), target.id, expiresAt);
  return json({ url: `https://t.me/${username}?start=${code}`, expiresAt });
}

export async function icsToChat(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  if (plan.state !== 'confirmed') throw new HttpError(409, 'not_confirmed');
  if (!ctx.me.tg_chat_id) throw new HttpError(409, 'telegram_not_linked');
  const t = tFor(isCreator ? memberLang(ctx.env, ctx.me) : plan.lang);
  const partner = ctx.partners[0];
  const r = await sendIcs(ctx.env, ctx.me.tg_chat_id, t, plan, partner?.name, ctx.tz);
  if (!r?.ok) throw new HttpError(502, 'telegram_failed');
  return json({ ok: true });
}
