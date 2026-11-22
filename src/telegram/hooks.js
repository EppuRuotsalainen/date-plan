// Telegram side effects of plan events: DM the other member(s) if they opted in.
// Plan-related DMs use the plan's language, like the web view.
import { tg } from './api.js';
import { tFor } from '../i18n.js';
import * as db from '../db.js';
import { log, logError } from '../log.js';
import { afterSend } from './deliver.js';
import { canDm, planDmText, planKeyboard, dateDmText, dateKeyboard, sendHtml } from './bot.js';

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
      await db.saveTgMessage(ctx.env.DB, { planId: plan.id, memberId: m.id, chatId: m.tg_chat_id, messageId: r.result.message_id, kind: 'plan' });
    }
  }
  log('publish', { plan: plan.id, dms: sent });
  return sent;
});

/** Remove the answer buttons from earlier plan DMs once the plan is locked in. */
async function freezePlanMessages(ctx, plan) {
  const t = tFor(plan.lang);
  const body = JSON.parse(plan.body);
  for (const msg of await db.tgMessages(ctx.env.DB, plan.id, 'plan')) {
    await tg(ctx.env, 'editMessageReplyMarkup', {
      chat_id: msg.chat_id, message_id: msg.message_id,
      reply_markup: planKeyboard(t, ctx.env, ctx.origin, plan, body, null, { answerable: false }),
    });
  }
}

export const onConfirmed = safe(async (ctx, plan, rescheduled) => {
  const t = tFor(plan.lang);
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    const kind = rescheduled ? 'rescheduled' : 'confirmed';
    await afterSend(ctx.env, m, await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, kind), await dateKeyboard(t, ctx.env, ctx.origin, plan, m)), { plan: plan.id, kind });
  }
  if (!rescheduled) await freezePlanMessages(ctx, plan);
});

export const onCancelled = safe(async (ctx, plan) => {
  const t = tFor(plan.lang);
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    await afterSend(ctx.env, m, await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, 'cancelled'), await dateKeyboard(t, ctx.env, ctx.origin, plan, m)), { plan: plan.id, kind: 'cancelled' });
  }
});
