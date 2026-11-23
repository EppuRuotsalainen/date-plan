// Cron Triggers (UTC):
//   */2 * * * *  → delayed "updated" notifications (partial index: ~0 rows read when idle),
//                  reminders of locked-in plans (src/reminders.js, partial index plans_upcoming),
//                  then the Healthchecks.io ping (HC_PING_URL, production only)
//   0 5 * * *    → open plans whose times have all passed → "Vanhentunut" (no messages), then
//                  "answer by" reminders (07:00 Helsinki in winter, 08:00 in summer)
import * as db from './db.js';
import { notify } from './notify/index.js';
import { responseNotice, reminderNotice } from './messages.js';
import { todayIn } from '../public/js/shared/fmt.js';
import { allTimesPassed } from '../public/js/shared/plan.js';
import { log } from './log.js';
import { pingHealthcheck } from './healthcheck.js';
import { dueReminders } from './reminders.js';
import { cleanEndedReminders, finishPlanMessages } from './telegram/sync.js';

export const DAILY_CRON = '0 5 * * *';

export async function runCron(event, env) {
  if (event.cron === DAILY_CRON) { await expirePlans(env); await purgeTombstones(env); return answerByReminders(env); }
  let sent;
  try {
    sent = await dueNotifications(env);
    sent += await dueReminders(env);
    await cleanEndedReminders(env); // reminder messages of plans that have ended (index: ~0 rows when idle)
  } catch (e) {
    await pingHealthcheck(env, false); // report the failed run, then fail as before
    throw e;
  }
  await pingHealthcheck(env, true);
  return sent;
}

export async function dueNotifications(env, now = Date.now()) {
  const due = await db.dueNotifications(env.DB, now);
  let sent = 0;
  for (const r of due) {
    const plan = await db.getPlan(env.DB, r.plan_id);
    if (!plan || plan.state !== 'open' || r.status === 'in_progress') {
      await db.clearDue(env.DB, r.plan_id, r.member_id, r.notify_due_at, now);
      continue;
    }
    const members = await db.pairMembersByPair(env.DB, plan.pair_id);
    const creator = members.find((m) => m.id === plan.creator_id);
    const responder = members.find((m) => m.id === r.member_id);
    const msg = await responseNotice(env, null, {
      // final + already notified once = a repeat Send that was coalesced → "päivitti vastauksensa"
      kind: r.status === 'final' ? (r.last_notified_at ? 'resent' : 'sent') : 'updated',
      plan, body: JSON.parse(plan.body), recipient: creator, responder, answers: JSON.parse(r.answers),
    });
    await notify(env, creator, msg, { planId: plan.id });
    await db.clearDue(env.DB, r.plan_id, r.member_id, r.notify_due_at, Date.now());
    sent++;
  }
  return sent;
}

/**
 * Open plans whose times (mine and the ones she suggested) have all started without a lock-in
 * → "Vanhentunut". No messages. A plan without times never expires.
 */
export async function expirePlans(env, now = Date.now()) {
  const rows = await db.openPlansWithAnswers(env.DB);
  let expired = 0;
  for (const r of rows) {
    let body, answers;
    try { body = JSON.parse(r.body); answers = JSON.parse(r.answers || '{}'); } catch { continue; }
    if (!allTimesPassed(body, answers, { tz: r.tz || env.TZ || 'Europe/Helsinki', now })) continue;
    if (await db.endPlan(env.DB, r.id, 'expired', now)) {
      expired++;
      log('expire', { plan: r.id });
      await finishPlanMessages(env, null, { id: r.id, lang: r.lang, body: r.body, state: 'expired' }); // her plan DM: no answer buttons
    }
  }
  return expired;
}

/**
 * Deleted plans kept as tombstones (their calendar link cancels the event) go for good a day after
 * their time; their public card and calendar links then show the neutral invalid-link page.
 */
export async function purgeTombstones(env, now = Date.now()) {
  const ids = await db.endedTombstones(env.DB, now - 24 * 3600e3);
  for (const id of ids) { await db.deletePlan(env.DB, id); log('purge', { plan: id }); }
  return ids.length;
}

export async function answerByReminders(env, now = Date.now()) {
  const today = todayIn(env.TZ || 'Europe/Helsinki', now);
  const plans = await db.overdueAnswerBy(env.DB, today);
  let sent = 0;
  for (const plan of plans) {
    const responses = await db.getResponses(env.DB, plan.id);
    const answered = responses.some((r) => r.member_id !== plan.creator_id && (r.status === 'final' || r.status === 'updated'));
    if (!answered) {
      const members = await db.pairMembersByPair(env.DB, plan.pair_id);
      const creator = members.find((m) => m.id === plan.creator_id);
      const other = members.find((m) => m.id !== plan.creator_id);
      await notify(env, creator, await reminderNotice(env, null, { plan, recipient: creator, responderName: other?.name || '' }), { planId: plan.id });
      sent++;
    }
    await db.markReminded(env.DB, plan.id, now);
  }
  return sent;
}
