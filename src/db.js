// All SQL lives here.

const PAIR_SELECT = `SELECT m.*, p.tz AS tz FROM members m JOIN pairs p ON p.id = m.pair_id`;

export async function pairMembersById(DB, memberId) {
  const { results } = await DB.prepare(
    `${PAIR_SELECT} WHERE m.pair_id = (SELECT pair_id FROM members WHERE id = ?1)`,
  ).bind(memberId).all();
  return results;
}
export async function pairMembersByTg(DB, tgUserId) {
  const { results } = await DB.prepare(
    `${PAIR_SELECT} WHERE m.pair_id = (SELECT pair_id FROM members WHERE tg_user_id = ?1)`,
  ).bind(tgUserId).all();
  return results;
}
export async function pairMembersByPair(DB, pairId) {
  const { results } = await DB.prepare(`${PAIR_SELECT} WHERE m.pair_id = ?1`).bind(pairId).all();
  return results;
}

export const setMemberLang = (DB, id, lang) =>
  DB.prepare(`UPDATE members SET lang = ?2 WHERE id = ?1`).bind(id, lang).run();

export const bumpTokenVer = (DB, id) =>
  DB.prepare(`UPDATE members SET token_ver = token_ver + 1 WHERE id = ?1 RETURNING token_ver`).bind(id).first();

// ---- plans ----

export const getPlan = (DB, id) => DB.prepare(`SELECT * FROM plans WHERE id = ?1`).bind(id).first();

export async function getResponses(DB, planId) {
  const { results } = await DB.prepare(`SELECT * FROM responses WHERE plan_id = ?1`).bind(planId).all();
  return results;
}

export async function listPlans(DB, pairId, memberId) {
  const { results } = await DB.prepare(
    `SELECT p.id, p.title, p.lang, p.state, p.ready, p.creator_id, p.answer_by, p.confirmed, p.confirmed_start,
            p.created_at, p.updated_at, CASE WHEN p.state = 'draft' THEN p.body END AS draft_body,
            r.status AS r_status, r.updated_at AS r_updated_at, r.sent_at AS r_sent_at,
            CASE WHEN json_extract(p.body, '$.type') = 'invite' THEN p.body END AS invite_body,
            CASE WHEN p.state = 'open' AND r.status IN ('final', 'updated') THEN p.body END AS answered_body,
            CASE WHEN json_extract(p.body, '$.type') = 'invite' OR (p.state = 'open' AND r.status IN ('final', 'updated')) THEN r.answers END AS r_answers,
            (SELECT v.first_at FROM plan_views v WHERE v.plan_id = p.id AND v.member_id = r.member_id) AS r_seen_at,
            (r.answers IS NOT NULL AND r.answers != '{}') AS r_has_answers
     FROM plans p
     LEFT JOIN responses r ON r.plan_id = p.id AND r.member_id != p.creator_id
     WHERE p.pair_id = ?1 AND (p.creator_id = ?2 OR p.state != 'draft') AND p.state != 'deleted'
     ORDER BY p.updated_at DESC
     LIMIT 200`,
  ).bind(pairId, memberId).all();
  return results;
}

export const countPlans = (DB, pairId) =>
  DB.prepare(`SELECT COUNT(*) AS n FROM plans WHERE pair_id = ?1`).bind(pairId).first('n');

export const insertPlan = (DB, p) =>
  DB.prepare(
    `INSERT INTO plans (id, pair_id, creator_id, lang, title, body, answer_by, state, created_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'draft', ?8, ?8)`,
  ).bind(p.id, p.pairId, p.creatorId, p.lang, p.title, p.body, p.answerBy || null, p.now).run();

/** Optimistic update; returns new rev or null on conflict / wrong state. */
export const updatePlanContent = (DB, p) =>
  DB.prepare(
    `UPDATE plans SET lang = ?3, title = ?4, body = ?5,
            reminded_at = CASE WHEN answer_by IS ?6 THEN reminded_at ELSE NULL END,
            answer_by = ?6, rev = rev + 1, updated_at = ?7
     WHERE id = ?1 AND rev = ?2 AND state IN ('draft', 'open')
     RETURNING rev`,
  ).bind(p.id, p.rev, p.lang, p.title, p.body, p.answerBy || null, p.now).first('rev');

/** draft → open with the cleaned content; creates the empty response rows. */
export function publishPlan(DB, planId, responderIds, now, title, body) {
  return DB.batch([
    DB.prepare(`UPDATE plans SET state = 'open', ready = 0, title = ?3, body = ?4, rev = rev + 1, updated_at = ?2 WHERE id = ?1 AND state = 'draft'`).bind(planId, now, title, body),
    ...responderIds.map((mid) =>
      DB.prepare(
        `INSERT OR IGNORE INTO responses (plan_id, member_id, answers, status, updated_at) VALUES (?1, ?2, '{}', 'in_progress', ?3)`,
      ).bind(planId, mid, now)),
  ]);
}

export const setReady = (DB, id, ready) =>
  DB.prepare(`UPDATE plans SET ready = ?2 WHERE id = ?1 AND state = 'draft' RETURNING ready`).bind(id, ready ? 1 : 0).first('ready');

export const countReadyDrafts = (DB, pairId, creatorId) =>
  DB.prepare(`SELECT COUNT(*) AS n FROM plans WHERE pair_id = ?1 AND creator_id = ?2 AND state = 'draft' AND ready = 1`)
    .bind(pairId, creatorId).first('n');

export const deletePlan = (DB, id) =>
  DB.batch([
    DB.prepare(`DELETE FROM responses WHERE plan_id = ?1`).bind(id),
    DB.prepare(`DELETE FROM tg_messages WHERE plan_id = ?1`).bind(id),
    DB.prepare(`DELETE FROM plan_views WHERE plan_id = ?1`).bind(id),
    DB.prepare(`DELETE FROM reminder_log WHERE plan_id = ?1`).bind(id),
    DB.prepare(`DELETE FROM plans WHERE id = ?1`).bind(id),
  ]);

export const confirmPlan = (DB, p) =>
  DB.prepare(
    `UPDATE plans SET state = 'confirmed', confirmed = ?2, confirmed_start = ?3,
            confirm_seq = confirm_seq + 1, confirmed_at = ?4, updated_at = ?4
     WHERE id = ?1 AND (?5 = 0 OR state = 'open') RETURNING confirm_seq`,
  ).bind(p.id, p.confirmed, p.start, p.now, p.onlyIfOpen ? 1 : 0).first('confirm_seq');

/** Invite reschedule: the plan's single time moves with the lock-in. */
export const setPlanBody = (DB, id, body, now) =>
  DB.prepare(`UPDATE plans SET body = ?2, rev = rev + 1, updated_at = ?3 WHERE id = ?1`).bind(id, body, now).run();

/** Revoke the public card link: shareVer + 1 inside the plan's JSON (no column, no migration). */
export const bumpShareVer = (DB, id, now) =>
  DB.prepare(
    `UPDATE plans SET body = json_set(body, '$.shareVer', COALESCE(json_extract(body, '$.shareVer'), 1) + 1), updated_at = ?2
     WHERE id = ?1 RETURNING json_extract(body, '$.shareVer') AS v`,
  ).bind(id, now).first('v');

/** "Sulje suunnitelma" (Ei käynyt) or the daily expiry (Vanhentunut): only an open plan; returns the id or null. */
export const endPlan = (DB, id, state, now) =>
  DB.prepare(`UPDATE plans SET state = ?2, updated_at = ?3 WHERE id = ?1 AND state = 'open' RETURNING id`).bind(id, state, now).first('id');

/** Open plans with the answers of the member who isn't the creator (for the daily expiry). */
export async function openPlansWithAnswers(DB) {
  const { results } = await DB.prepare(
    `SELECT p.id, p.lang, p.body, pr.tz AS tz, r.answers AS answers
       FROM plans p JOIN pairs pr ON pr.id = p.pair_id
       LEFT JOIN responses r ON r.plan_id = p.id AND r.member_id != p.creator_id
      WHERE p.state = 'open'`,
  ).all();
  return results;
}

export const cancelPlan = (DB, id, now) =>
  DB.prepare(
    `UPDATE plans SET state = 'cancelled', confirm_seq = confirm_seq + 1, updated_at = ?2
     WHERE id = ?1 AND state = 'confirmed' RETURNING confirm_seq`,
  ).bind(id, now).first('confirm_seq');

// ---- responses ----

export const upsertResponse = (DB, r) =>
  DB.prepare(
    `INSERT INTO responses (plan_id, member_id, answers, status, sent_at, notify_due_at, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
     ON CONFLICT(plan_id, member_id) DO UPDATE SET
       answers = excluded.answers, status = excluded.status, sent_at = excluded.sent_at,
       notify_due_at = excluded.notify_due_at, updated_at = excluded.updated_at`,
  ).bind(r.planId, r.memberId, r.answers, r.status, r.sentAt ?? null, r.notifyDueAt ?? null, r.now).run();

export const markNotified = (DB, planId, memberId, now) =>
  DB.prepare(`UPDATE responses SET last_notified_at = ?3 WHERE plan_id = ?1 AND member_id = ?2`)
    .bind(planId, memberId, now).run();

// ---- cron ----

export async function dueNotifications(DB, now) {
  const { results } = await DB.prepare(
    `SELECT r.plan_id, r.member_id, r.answers, r.status, r.notify_due_at, r.last_notified_at
     FROM responses r WHERE r.notify_due_at <= ?1 LIMIT 25`,
  ).bind(now).all();
  return results;
}
export const clearDue = (DB, planId, memberId, due, now) =>
  DB.prepare(
    `UPDATE responses SET notify_due_at = NULL, last_notified_at = ?4
     WHERE plan_id = ?1 AND member_id = ?2 AND notify_due_at = ?3`,
  ).bind(planId, memberId, due, now).run();

export async function overdueAnswerBy(DB, today) {
  const { results } = await DB.prepare(
    `SELECT * FROM plans WHERE state = 'open' AND reminded_at IS NULL AND answer_by < ?1 LIMIT 50`,
  ).bind(today).all();
  return results;
}
export const markReminded = (DB, id, now) =>
  DB.prepare(`UPDATE plans SET reminded_at = ?2 WHERE id = ?1`).bind(id, now).run();

// ---- telegram (v1.5) ----

/** New invite for a member; their earlier unused invites stop working (only the latest one works). */
export const insertInvite = (DB, codeHash, memberId, expiresAt) =>
  DB.batch([
    DB.prepare(`DELETE FROM tg_invites WHERE member_id = ?1 AND used_at IS NULL`).bind(memberId),
    DB.prepare(`INSERT INTO tg_invites (code_hash, member_id, expires_at) VALUES (?1, ?2, ?3)`).bind(codeHash, memberId, expiresAt),
  ]);

/** member_id → expires_at of their current (unused, unexpired) invite. */
export async function activeInvites(DB, memberIds, now) {
  if (!memberIds.length) return {};
  const { results } = await DB.prepare(
    `SELECT member_id, MAX(expires_at) AS exp FROM tg_invites
     WHERE used_at IS NULL AND expires_at > ?1 AND member_id IN (${memberIds.map((_, i) => `?${i + 2}`).join(',')})
     GROUP BY member_id`,
  ).bind(now, ...memberIds).all();
  return Object.fromEntries(results.map((r) => [r.member_id, r.exp]));
}

/** Atomically consume an unused, unexpired invite; returns member_id or null. */
export const useInvite = (DB, codeHash, now) =>
  DB.prepare(
    `UPDATE tg_invites SET used_at = ?2 WHERE code_hash = ?1 AND used_at IS NULL AND expires_at > ?2 RETURNING member_id`,
  ).bind(codeHash, now).first('member_id');

export const linkTelegram = (DB, memberId, userId, chatId, now) =>
  DB.batch([
    // a Telegram account can belong to one member only: unlink it elsewhere first
    DB.prepare(`UPDATE members SET tg_user_id = NULL, tg_chat_id = NULL, tg_dm = 0 WHERE tg_user_id = ?1 AND id != ?2`).bind(userId, memberId),
    DB.prepare(`UPDATE members SET tg_user_id = ?2, tg_chat_id = ?3, tg_dm = 1, tg_linked_at = ?4, tg_blocked_at = NULL WHERE id = ?1`).bind(memberId, userId, chatId, now),
  ]);

/** /start → on (also clears a "blocked" mark: they're talking to the bot again), /stop → off. */
export const setDm = (DB, memberId, on) =>
  DB.prepare(`UPDATE members SET tg_dm = ?2, tg_blocked_at = CASE WHEN ?2 = 1 THEN NULL ELSE tg_blocked_at END WHERE id = ?1`)
    .bind(memberId, on ? 1 : 0).run();

// ---- the bot's messages per plan (kept in sync with the plan: telegram/sync.js) ----

/** Record a sent bot message. kind: plan | date | ics | reminder | notice; seq: the lock-in it belongs to. */
export const saveTgMessage = (DB, m) =>
  DB.prepare(
    `INSERT OR REPLACE INTO tg_messages (chat_id, message_id, plan_id, member_id, kind, seq, created_at, ends_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
  ).bind(m.chatId, m.messageId, m.planId, m.memberId, m.kind, m.seq || 0, m.createdAt || Date.now(), m.endsAt ?? null).run();

/** A plan's recorded bot messages (all, or one kind). */
export async function tgMessages(DB, planId, kind = null) {
  const { results } = kind
    ? await DB.prepare(`SELECT * FROM tg_messages WHERE plan_id = ?1 AND kind = ?2`).bind(planId, kind).all()
    : await DB.prepare(`SELECT * FROM tg_messages WHERE plan_id = ?1`).bind(planId).all();
  return results;
}

/** Forget messages (after deleting or editing them in Telegram, or when that wasn't possible). */
export async function forgetTgMessages(DB, rows) {
  if (!rows.length) return;
  await DB.batch(rows.map((r) => DB.prepare(`DELETE FROM tg_messages WHERE chat_id = ?1 AND message_id = ?2`).bind(r.chat_id, r.message_id)));
}

/** Reminder messages whose plan has ended (partial index: ~0 rows when idle). */
export async function endedReminderMessages(DB, now, limit = 50) {
  const { results } = await DB.prepare(`SELECT * FROM tg_messages WHERE kind = 'reminder' AND ends_at < ?1 LIMIT ?2`).bind(now, limit).all();
  return results;
}

/** Deleting a locked-in, upcoming plan: after the cancel, hide it as a tombstone ('deleted'). */
export const tombstonePlan = (DB, id, now) =>
  DB.prepare(`UPDATE plans SET state = 'deleted', updated_at = ?2 WHERE id = ?1 AND state = 'cancelled' RETURNING id`).bind(id, now).first('id');

/** Tombstones whose time has passed: their calendar cancellation isn't needed any more. */
export async function endedTombstones(DB, before) {
  const { results } = await DB.prepare(`SELECT id FROM plans WHERE state = 'deleted' AND confirmed_start < ?1 LIMIT 50`).bind(before).all();
  return results.map((r) => r.id);
}

// ---- observability: delivery and "Avattu" ----

/** Delivery of the plan message to a member: 'sent' | 'failed' | 'blocked' | 'none'. */
export const setDmStatus = (DB, planId, memberId, status, at) =>
  DB.prepare(`UPDATE responses SET dm_status = ?3, dm_at = ?4 WHERE plan_id = ?1 AND member_id = ?2`)
    .bind(planId, memberId, status, at).run();

/** Telegram says the member blocked the bot: messages off until they /start again. */
export const markTgBlocked = (DB, memberId, now) =>
  DB.prepare(`UPDATE members SET tg_dm = 0, tg_blocked_at = ?2 WHERE id = ?1`).bind(memberId, now).run();

/** When the plan message was sent (plans sent before delivery status was recorded). */
export const tgPlanMessageAt = (DB, planId, memberId) =>
  DB.prepare(`SELECT created_at FROM tg_messages WHERE plan_id = ?1 AND member_id = ?2 AND kind = 'plan'`)
    .bind(planId, memberId).first('created_at');

export async function planViews(DB, planId) {
  const { results } = await DB.prepare(`SELECT member_id, first_at, last_at FROM plan_views WHERE plan_id = ?1`).bind(planId).all();
  return results;
}

/** Answering counts as opening (Telegram button taps open nothing): a first open, only if none yet. */
export const recordFirstView = (DB, planId, memberId, now) =>
  DB.prepare(`INSERT INTO plan_views (plan_id, member_id, first_at, last_at) VALUES (?1, ?2, ?3, ?3) ON CONFLICT(plan_id, member_id) DO NOTHING`)
    .bind(planId, memberId, now).run();

/** Record an open (the caller throttles): first_at stays, last_at moves. */
export const recordView = (DB, planId, memberId, now) =>
  DB.prepare(
    `INSERT INTO plan_views (plan_id, member_id, first_at, last_at) VALUES (?1, ?2, ?3, ?3)
     ON CONFLICT(plan_id, member_id) DO UPDATE SET last_at = excluded.last_at
     RETURNING first_at, last_at`,
  ).bind(planId, memberId, now).first();

// ---------- reminders ----------

export const setMemberReminders = (DB, id, json) =>
  DB.prepare(`UPDATE members SET reminders = ?2 WHERE id = ?1`).bind(id, json).run();

/** Locked-in plans starting in (from, to] (partial index plans_upcoming), with the pair's time zone. */
export async function upcomingConfirmed(DB, from, to) {
  const { results } = await DB.prepare(
    `SELECT p.id, p.pair_id, p.creator_id, p.lang, p.title, p.body, p.confirmed, p.confirmed_at, p.confirm_seq, pr.tz AS tz,
            (SELECT group_concat(r.member_id) FROM responses r WHERE r.plan_id = p.id AND r.no_remind = 1) AS no_remind
       FROM plans p JOIN pairs pr ON pr.id = p.pair_id
      WHERE p.state = 'confirmed' AND p.confirmed_start > ?1 AND p.confirmed_start <= ?2`,
  ).bind(from, to).all();
  return results;
}

/** Claim a reminder before sending: the row's id if this run inserted it, null if it was already there. */
export const claimReminder = (DB, r) =>
  DB.prepare(
    `INSERT INTO reminder_log (plan_id, member_id, kind, seq, status, at) VALUES (?1, ?2, ?3, ?4, ?5, ?6)
     ON CONFLICT DO NOTHING RETURNING plan_id`,
  ).bind(r.planId, r.memberId, r.kind, r.seq, r.status, r.now).first('plan_id');

export const setReminderStatus = (DB, r) =>
  DB.prepare(`UPDATE reminder_log SET status = ?5, at = ?6 WHERE plan_id = ?1 AND member_id = ?2 AND kind = ?3 AND seq = ?4`)
    .bind(r.planId, r.memberId, r.kind, r.seq, r.status, r.now).run();

/** "Ei muistutusta minulle" on one plan, for the answering member only (their response row). */
export const setNoRemind = (DB, planId, memberId, off) =>
  DB.prepare(`UPDATE responses SET no_remind = ?3 WHERE plan_id = ?1 AND member_id = ?2 RETURNING no_remind`).bind(planId, memberId, off ? 1 : 0).first('no_remind');

/** What was done for a plan's current lock-in. */
export async function reminderLog(DB, planId, seq) {
  const { results } = await DB.prepare(`SELECT member_id, kind, status, at FROM reminder_log WHERE plan_id = ?1 AND seq = ?2`).bind(planId, seq).all();
  return results;
}
