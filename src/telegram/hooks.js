// Telegram side effects of plan events: DM the other member(s) if they opted in.
// Plan-related DMs use the plan's language, like the web view.
import { tg } from './api.js';
import { tFor } from '../i18n.js';
import * as db from '../db.js';
import { canDm, planDmText, planKeyboard, dateDmText, dateKeyboard, sendHtml } from './bot.js';

const safe = (fn) => async (...args) => { try { return await fn(...args); } catch (e) { console.error('telegram hook', e?.message); return 0; } };
const creatorName = (ctx, plan) => ctx.members.find((m) => m.id === plan.creator_id)?.name || '';

/** DM the plan to opted-in partners; returns how many DMs went out. */
export const onPublished = safe(async (ctx, plan, body) => {
  const t = tFor(plan.lang);
  let sent = 0;
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    const r = await sendHtml(ctx.env, m.tg_chat_id, planDmText(t, plan, body, creatorName(ctx, plan)),
      planKeyboard(t, ctx.env, ctx.origin, plan, body));
    if (r?.ok) {
      sent++;
      await db.saveTgMessage(ctx.env.DB, { planId: plan.id, memberId: m.id, chatId: m.tg_chat_id, messageId: r.result.message_id, kind: 'plan' });
    }
  }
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
    await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, rescheduled ? 'rescheduled' : 'confirmed'), await dateKeyboard(t, ctx.env, ctx.origin, plan, m));
  }
  if (!rescheduled) await freezePlanMessages(ctx, plan);
});

export const onCancelled = safe(async (ctx, plan) => {
  const t = tFor(plan.lang);
  for (const m of ctx.partners) {
    if (!canDm(ctx.env, m)) continue;
    await sendHtml(ctx.env, m.tg_chat_id, dateDmText(t, plan, 'cancelled'), await dateKeyboard(t, ctx.env, ctx.origin, plan, m));
  }
});
