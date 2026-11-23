// Telegram side effects of plan events: DM the other member(s) if they opted in.
// Plan-related DMs use the plan's language, like the web view.
import { tFor } from '../i18n.js';
import * as db from '../db.js';
import { log, logError } from '../log.js';
import { afterSend } from './deliver.js';
import { canDm, planDmText, planKeyboard, dateDmText, dateKeyboard, sendHtml } from './bot.js';
import { track, afterLockIn, afterCancel } from './sync.js';

const safe = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { logError('telegram_hook', e); return 0; } };
const creatorName = (ctx, plan) => ctx.members.find((m) => m.id === plan.creator_id)?.name || '';

/** DM the plan to opted-in partners; returns how many DMs went out. */
export const onPublished = safe(async (ctx, plan, body) => {
  const t = tFor(plan.lang);
  let sent = 0;
  for (const m of ctx.partners) {
    const at = Date.now();
    if (!canDm(ctx.env, m)) {
      // not on Telegram, or messages off: recorded so the plan view can say "Jaa linkki itse"
      await db.setDmStatus(ctx.env.DB, plan.id, m.id, 'none', at);
      log('dm', { kind: 'plan', plan: plan.id, member: m.id, ok: false, reason: m.tg_chat_id ? 'messages_off' : 'not_linked' });
      continue;
    }
    const r = await sendHtml(ctx.env, m.tg_chat_id, planDmText(t, plan, body, creatorName(ctx, plan)),
      planKeyboard(t, ctx.env, ctx.origin, plan, body));
    const d = await afterSend(ctx.env, m, r, { plan: plan.id, kind: 'plan' });
    await db.setDmStatus(ctx.env.DB, plan.id, m.id, d.ok ? 'sent' : d.reason === 'blocked' ? 'blocked' : 'failed', at);
    if (d.ok) {
      sent++;
      await track(ctx.env, r, { chatId: m.tg_chat_id, planId: plan.id, memberId: m.id, kind: 'plan' });
    }
  }
  log('publish', { plan: plan.id, dms: sent });
  return sent;
});

/** "🍻 Sovittu!" / "Uusi aika:" to the other member(s); then what's out of date is cleaned (sync.js). */
export const onConfirmed = safe(async (ctx, plan, rescheduled) => {
  const t = tFor(plan.lang);
  const seq = plan.confirm_seq;
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    const kind = rescheduled ? 'rescheduled' : 'confirmed';
    const r = await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, kind), await dateKeyboard(t, ctx.env, ctx.origin, plan, m));
    await afterSend(ctx.env, m, r, { plan: plan.id, kind });
    await track(ctx.env, r, { chatId: m.tg_chat_id, planId: plan.id, memberId: m.id, kind: 'date', seq });
  }
  await afterLockIn(ctx.env, plan, seq); // the plan DM goes; on a reschedule also the older times and their reminders
});

/** "Peruttu:" (with "Poista kalenterista") to the other member(s); the plan's earlier messages are cleaned. */
export const onCancelled = safe(async (ctx, plan) => {
  const t = tFor(plan.lang);
  const seq = plan.confirm_seq;
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    const r = await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, 'cancelled'), await dateKeyboard(t, ctx.env, ctx.origin, plan, m));
    await afterSend(ctx.env, m, r, { plan: plan.id, kind: 'cancelled' });
    await track(ctx.env, r, { chatId: m.tg_chat_id, planId: plan.id, memberId: m.id, kind: 'date', seq });
  }
  await afterCancel(ctx.env, plan, seq);
});
