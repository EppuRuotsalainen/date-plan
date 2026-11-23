import { HttpError, json, readJson } from './http.js';
import { lang as validLang, reminderInput } from './validate.js';
import { memberReminders } from '../public/js/shared/reminders.js';
import { signToken } from './token.js';
import { baseUrl } from './messages.js';
import * as db from './db.js';
import { tFor, memberLang } from './i18n.js';
import { setMenuButton, botUsername } from './telegram/bot.js';

const pub = (m) => ({ id: m.id, name: m.name });

export async function getMe(ctx) {
  const m = ctx.me;
  const p = ctx.partners[0];
  // Admin (Settings): when each member's current invite expires (null = none).
  const inv = m.is_admin && ctx.scope === '*' && ctx.env.TG_BOT_TOKEN
    ? await db.activeInvites(ctx.env.DB, [m.id, p?.id].filter(Boolean), Date.now()) : null;
  const tgOf = (x) => ({
    linked: !!x.tg_user_id, dm: !!x.tg_dm, blocked: !!x.tg_blocked_at, // blocked: Telegram said the bot is blocked
    ...(inv ? { inviteExpiresAt: inv[x.id] || null } : {}),
  });
  return json({
    me: {
      ...pub(m), lang: m.lang, canPropose: !!m.can_propose, isAdmin: !!m.is_admin,
      telegram: tgOf(m),
      reminders: memberReminders(m.reminders), // { on, at }: my own; the default timing of my new plans
    },
    partner: p ? { ...pub(p), telegram: tgOf(p) } : null,
    tz: ctx.tz,
    scope: ctx.scope,
    via: ctx.via,
    telegramBot: !!ctx.env.TG_BOT_TOKEN,
    botUsername: ctx.env.TG_BOT_TOKEN ? await botUsername(ctx.env).catch(() => null) : null, // for "back to the bot" links
    defaultLang: ctx.env.DEFAULT_LANG || 'fi',
  });
}

export async function patchMe(ctx, req) {
  const body = await readJson(req, 1024);
  if ('lang' in body) {
    const l = body.lang === null ? null : validLang(body.lang);
    await db.setMemberLang(ctx.env.DB, ctx.me.id, l);
    if (ctx.me.tg_chat_id) {
      ctx.exec.waitUntil(setMenuButton(ctx.env, ctx.origin, ctx.me.tg_chat_id, tFor(l || memberLang(ctx.env, { lang: null }))).catch(() => {}));
    }
  }
  if ('reminders' in body) {
    const r = reminderInput(body.reminders, 'reminders', { member: true });
    await db.setMemberReminders(ctx.env.DB, ctx.me.id, JSON.stringify(r));
  }
  return json({ ok: true });
}

/** Admin: get (and optionally rotate) a member's main link. */
export async function memberLink(ctx, req, memberId) {
  if (!ctx.me.is_admin || ctx.scope !== '*') throw new HttpError(403, 'forbidden');
  const body = await readJson(req, 1024);
  const target = ctx.members.find((m) => m.id === memberId);
  if (!target) throw new HttpError(404, 'not_found');
  let ver = target.token_ver;
  if (body.rotate === true) ver = (await db.bumpTokenVer(ctx.env.DB, target.id)).token_ver;
  const tok = await signToken(ctx.env.TOKEN_SECRET, { memberId: target.id, ver, scope: '*' });
  return json({ url: `${baseUrl(ctx.env, ctx.origin)}/#k=${tok}`, rotated: body.rotate === true });
}
