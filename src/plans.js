// Plan, response, send and lock-in handlers.
// "creator" / "answerer" is decided per plan from creator_id — never from the token.
import { HttpError, json, readJson } from './http.js';
import { validatePlan, validateAnswers, str, richText, LIMITS, reminderInput } from './validate.js';
import { reminderView, myReminderView } from './reminders.js';
import { derivedStatus, cleanBody, pastIssues, isInvite, inviteParts, chosenReply, slotPlace, slotLink, suggestedTimes, ownOptions, nothingLockable } from '../public/js/shared/plan.js';
import { tFor } from './i18n.js';
import { slotRange } from '../public/js/shared/fmt.js';
import { randomId } from './token.js';
import { notify } from './notify/index.js';
import { responseNotice, autoConfirmedNotice, planLink } from './messages.js';
import * as db from './db.js';
import { onPublished, onConfirmed, onCancelled } from './telegram/hooks.js';
import { afterDelete, finishPlanMessages } from './telegram/sync.js';
import { icsUrl } from './ics.js';
import { log } from './log.js';

const UPDATE_DELAY_MS = 2 * 60 * 1000;   // "updated" notification after ~2 min of inactivity
const SEND_COALESCE_MS = 60 * 1000;      // repeated Sends within a minute → one delayed notice
const VIEW_THROTTLE_MS = 5 * 60 * 1000;  // "Avattu": at most one write per member and plan every 5 min

const now = () => Date.now();
const parse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export async function loadPlan(ctx, id) {
  const plan = await db.getPlan(ctx.env.DB, id);
  // 'deleted': a tombstone (kept only so its calendar link can still cancel the event)
  if (!plan || plan.pair_id !== ctx.pairId || plan.state === 'deleted') throw new HttpError(404, 'not_found');
  if (ctx.scope !== '*' && ctx.scope !== plan.id) throw new HttpError(404, 'not_found');
  const isCreator = plan.creator_id === ctx.me.id;
  if (plan.state === 'draft' && !isCreator) throw new HttpError(404, 'not_found');
  return { plan, isCreator, body: parse(plan.body, { questions: [] }) };
}
const requireCreator = (isCreator) => { if (!isCreator) throw new HttpError(403, 'forbidden'); };
const requireFullScope = (ctx) => { if (ctx.scope !== '*') throw new HttpError(403, 'forbidden'); };

function planOut(p) {
  return {
    id: p.id, creatorId: p.creator_id, lang: p.lang, title: p.title, body: parse(p.body, {}),
    rev: p.rev, state: p.state, ready: !!p.ready, confirmed: parse(p.confirmed), confirmSeq: p.confirm_seq,
    createdAt: p.created_at, updatedAt: p.updated_at,
  };
}
function responseOut(r, members) {
  return {
    memberId: r.member_id,
    name: members.find((m) => m.id === r.member_id)?.name || '',
    answers: parse(r.answers, {}),
    status: r.status,
    sentAt: r.sent_at,
    updatedAt: r.updated_at,
  };
}

/**
 * My status for a poll she answered where nothing can be locked in (every time "no", nothing of
 * hers still ahead): "Ei käy", neutral, instead of a green "Vastattu". Invites keep her reply's tag.
 */
function creatorStatus(status, body, answers, tz) {
  if ((status === 'final' || status === 'updated') && !isInvite(body) && nothingLockable(body, answers, { tz })) return 'nofit';
  return status;
}

const replyOut = (body, answers) => {
  const r = chosenReply(body, answers);
  return r ? { label: r.label, tag: r.tag } : null;
};

// ---------- read ----------

export async function list(ctx) {
  const rows = await db.listPlans(ctx.env.DB, ctx.pairId, ctx.me.id);
  const listStatus = (r) => {
    const s = derivedStatus(r.state, r.r_status, !!r.r_has_answers, !!r.ready);
    return r.creator_id === ctx.me.id && r.answered_body ? creatorStatus(s, parse(r.answered_body, {}), parse(r.r_answers, {}), ctx.tz) : s;
  };
  const items = rows
    .filter((r) => ctx.scope === '*' || r.id === ctx.scope)
    .map((r) => ({
      id: r.id,
      title: r.title,
      lang: r.lang,
      isCreator: r.creator_id === ctx.me.id,
      state: r.state,
      status: listStatus(r),
      ready: !!r.ready,
      issues: r.draft_body && r.creator_id === ctx.me.id ? issueSummary(parse(r.draft_body, {}), ctx.tz) : undefined,
      answerBy: r.answer_by,
      confirmed: parse(r.confirmed),
      sentAt: r.r_sent_at,
      seenAt: r.creator_id === ctx.me.id ? r.r_seen_at || null : undefined, // when she first opened it
      updatedAt: Math.max(r.updated_at, r.r_updated_at || 0),
      reply: r.invite_body ? replyOut(parse(r.invite_body, {}), parse(r.r_answers, {})) : undefined,
    }));
  return json({ plans: items });
}

export async function get(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  const rows = plan.state === 'draft' ? [] : await db.getResponses(ctx.env.DB, plan.id);
  const out = {
    plan: planOut(plan),
    role: isCreator ? 'creator' : 'answerer',
    creatorName: ctx.members.find((m) => m.id === plan.creator_id)?.name || '',
  };
  const others = rows.filter((r) => r.member_id !== plan.creator_id);
  if (isCreator) {
    out.responses = others.map((r) => responseOut(r, ctx.members));
    const r0 = others[0];
    out.status = derivedStatus(plan.state, r0?.status, r0 && r0.answers !== '{}', !!plan.ready);
    if (plan.state === 'open') out.status = creatorStatus(out.status, parse(plan.body, {}), parse(r0?.answers, {}), ctx.tz);
  } else {
    const mine = rows.find((r) => r.member_id === ctx.me.id);
    out.myResponse = mine ? responseOut(mine, ctx.members) : { answers: {}, status: 'in_progress' };
    out.status = derivedStatus(plan.state, mine?.status, mine && mine.answers !== '{}');
  }
  if (plan.state === 'confirmed') out.icsUrl = await icsUrl(ctx.env, ctx.origin, plan, isCreator ? 'c' : 'a', ctx.me);
  if (plan.state === 'confirmed') {
    const withOptOut = { ...plan, optedOut: rows.filter((r) => r.no_remind).map((r) => r.member_id) };
    if (isCreator) out.reminders = await reminderView(ctx.env, withOptOut, ctx.members, ctx.tz);
    else out.myReminders = myReminderView(ctx.env, withOptOut, ctx.members, ctx.me.id, ctx.tz); // her card
  }
  if (plan.state !== 'draft') {
    const resp = others[0];
    const views = await db.planViews(ctx.env.DB, plan.id);
    // the app's background refresh (?poll=1) doesn't count as opening the plan
    if (new URL(req.url).searchParams.get('poll') !== '1') await noteView(ctx, plan, isCreator, resp, views);
    if (isCreator) {
      const pv = resp && views.find((v) => v.member_id === resp.member_id);
      // answering counts as opening; answers from before that was recorded: the answer time
      const answeredAt = resp && resp.answers !== '{}' ? resp.sent_at || resp.updated_at : null;
      out.partnerViews = pv ? { first: pv.first_at, last: pv.last_at } : answeredAt ? { first: answeredAt, last: answeredAt } : null;
      out.delivery = resp ? await deliveryOf(ctx, plan, resp) : null;
    } else {
      // mutual: she sees when I opened the plan after she sent her answer
      const cv = views.find((v) => v.member_id === plan.creator_id);
      const mine = rows.find((r) => r.member_id === ctx.me.id);
      out.seenByCreatorAt = mine?.sent_at && cv && cv.last_at >= mine.sent_at ? cv.last_at : null;
    }
  }
  return json(out);
}

/**
 * "Avattu": first/last open per member and plan. Throttled: written only for a first open, when
 * the last one is older than VIEW_THROTTLE_MS, or (for me) when she has sent since my last look, so
 * "Eppu näki vastauksesi" is never stale. views is updated in place.
 */
async function noteView(ctx, plan, isCreator, resp, views) {
  const t = now();
  const v = views.find((x) => x.member_id === ctx.me.id);
  const answeredSince = isCreator && resp?.sent_at && (!v || v.last_at < resp.sent_at);
  if (v && t - v.last_at < VIEW_THROTTLE_MS && !answeredSince) return;
  const row = await db.recordView(ctx.env.DB, plan.id, ctx.me.id, t);
  if (v) Object.assign(v, row); else views.push({ member_id: ctx.me.id, ...row });
  log('open', { plan: plan.id, member: ctx.me.id, role: isCreator ? 'creator' : 'answerer', first: !v, via: ctx.via || 'link' });
}

/** Plan message delivery to her; plans sent before this was recorded fall back to tg_messages. */
async function deliveryOf(ctx, plan, resp) {
  if (resp.dm_status) return { status: resp.dm_status, at: resp.dm_at };
  const at = await db.tgPlanMessageAt(ctx.env.DB, plan.id, resp.member_id);
  return at ? { status: 'sent', at } : null;
}

// ---------- creator: build ----------

export async function create(ctx, req) {
  requireFullScope(ctx);
  if (!ctx.me.can_propose) throw new HttpError(403, 'forbidden');
  const input = validatePlan(await readJson(req, LIMITS.bodyBytes), { strict: false });
  const count = await db.countPlans(ctx.env.DB, ctx.pairId);
  if (count >= LIMITS.plansPerPair) throw new HttpError(409, 'too_many_plans');
  const id = randomId(12);
  await db.insertPlan(ctx.env.DB, {
    id, pairId: ctx.pairId, creatorId: ctx.me.id, lang: input.lang, title: input.title,
    body: JSON.stringify(input.body), answerBy: input.body.answerBy, now: now(),
  });
  return json({ plan: planOut(await db.getPlan(ctx.env.DB, id)) }, 201);
}

export async function update(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  const raw = await readJson(req, LIMITS.bodyBytes);
  if (!['draft', 'open'].includes(plan.state)) throw new HttpError(409, 'locked');
  const input = validatePlan(raw, { strict: plan.state === 'open' });
  const rev = await db.updatePlanContent(ctx.env.DB, {
    id, rev: Number(raw.rev), lang: input.lang, title: input.title,
    body: JSON.stringify(input.body), answerBy: input.body.answerBy, now: now(),
  });
  if (rev == null) throw new HttpError(409, 'conflict');
  return json({ rev });
}

/**
 * Delete a plan; its bot messages are cleaned in both chats (sync.js). A locked-in plan that's still
 * ahead is cancelled first (the other member gets "Peruttu" with "Poista kalenterista") and kept
 * hidden as a tombstone until its time has passed, so the calendar link can still cancel the event;
 * the daily cron removes it then.
 */
export async function remove(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  const rows = await db.tgMessages(ctx.env.DB, id);
  if (plan.state === 'confirmed' && plan.confirmed_start > now()) {
    const seq = await db.cancelPlan(ctx.env.DB, id, now());
    await db.tombstonePlan(ctx.env.DB, id, now());
    const cancelled = { ...plan, state: 'cancelled', confirm_seq: seq };
    ctx.exec.waitUntil((async () => {
      await onCancelled(ctx, cancelled); // "Peruttu" + the plan's earlier messages cleaned
      await afterDelete(ctx.env, (await db.tgMessages(ctx.env.DB, id)).filter((r) => r.kind === 'notice')); // and my notices
    })());
    log('delete', { plan: id, tombstone: true });
    return json({ ok: true });
  }
  await db.deletePlan(ctx.env.DB, id);
  ctx.exec.waitUntil(afterDelete(ctx.env, rows));
  log('delete', { plan: id, tombstone: false });
  return json({ ok: true });
}

/**
 * Send a draft: clean incomplete rows, validate strictly, open it and DM the other member(s)
 * on Telegram where they've opted in. Returns whether a Telegram DM went out and the web link.
 */
export async function publish(ctx, req, id) {
  const { plan, isCreator, body } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  let delivered = 0;
  if (plan.state === 'draft') {
    const clean = validatePlan({
      lang: plan.lang,
      title: plan.title || tFor(plan.lang)('b.headlinePh'),
      body: cleanBody(body),
    }, { strict: true });
    const bodyJson = JSON.stringify(clean.body);
    await db.publishPlan(ctx.env.DB, plan.id, ctx.partners.map((m) => m.id), now(), clean.title, bodyJson);
    Object.assign(plan, { state: 'open', ready: 0, title: clean.title, body: bodyJson });
    delivered = (await onPublished(ctx, plan, clean.body)) || 0;
  }
  return json({ plan: planOut(plan), shareUrl: await shareUrl(ctx, plan.id), delivered: delivered > 0 });
}

export async function setReady(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  const { ready } = await readJson(req, 256);
  if (plan.state !== 'draft') throw new HttpError(409, 'not_draft');
  const r = await db.setReady(ctx.env.DB, plan.id, ready === true);
  return json({ ready: !!r });
}

/** Past answer-by date / time slots in a draft (shown as a warning before sending). */
function issueSummary(body, tz) {
  const { answerByPast, pastSlots } = pastIssues(body, tz);
  if (!answerByPast && !pastSlots.length) return null;
  return {
    answerBy: answerByPast ? body.answerBy : null,
    pastSlots: pastSlots.map(({ date, start, end }) => ({ date, start, end })),
  };
}

/** The partner's plan-scoped link (what the Share button sends). */
export async function shareUrl(ctx, planId) {
  const partner = ctx.partners[0];
  return partner ? planLink(ctx.env, ctx.origin, partner, planId) : null;
}
export async function share(ctx, req, id) {
  const { isCreator, plan } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  if (plan.state === 'draft') throw new HttpError(409, 'not_published');
  return json({ shareUrl: await shareUrl(ctx, id) });
}

// ---------- answerer ----------

async function writeResponse(ctx, req, id, sending) {
  const { plan, isCreator, body } = await loadPlan(ctx, id);
  if (isCreator) throw new HttpError(403, 'forbidden');
  const raw = await readJson(req, LIMITS.bodyBytes);
  const r = await applyAnswers(ctx.env, ctx.origin, ctx.exec, {
    plan, body, me: ctx.me, members: ctx.members, answers: raw.answers ?? {}, sending,
  });
  return json(r);
}

/**
 * Save an answerer's answers (web, Mini App or Telegram inline buttons).
 * sending=true marks the answer final and notifies the creator now (coalesced);
 * edits after sending mark it "updated" and schedule one delayed notice.
 */
export async function applyAnswers(env, origin, exec, { plan, body, me, members, answers: input, sending }) {
  if (plan.state !== 'open') throw new HttpError(409, 'locked');
  const rows = await db.getResponses(env.DB, plan.id);
  const cur = rows.find((r) => r.member_id === me.id);
  const answers = validateAnswers(body, input, { prev: parse(cur?.answers, {}), tz: me.tz || env.TZ || 'Europe/Helsinki' });
  const t = now();
  const wasSent = cur && (cur.status === 'final' || cur.status === 'updated');
  const sentBefore = !!cur?.sent_at; // a repeat Send → "päivitti vastauksensa", not a second "vastasi"
  // Invite with auto-confirm: a yes-tagged button locks the plan in right away.
  const reply = chosenReply(body, answers);
  const autoConfirm = !!(isInvite(body) && body.autoConfirm && reply?.tag === 'yes' && (sending || wasSent));

  let status, notifyDueAt = null, notifyNow = false;
  if (sending) {
    status = 'final';
    if (cur?.last_notified_at && t - cur.last_notified_at < SEND_COALESCE_MS) notifyDueAt = t + UPDATE_DELAY_MS;
    else notifyNow = true;
  } else if (wasSent) {
    status = 'updated';
    notifyDueAt = t + UPDATE_DELAY_MS; // sliding: each edit pushes the notice back
  } else {
    status = 'in_progress';
  }
  if (autoConfirm) { notifyNow = false; notifyDueAt = null; } // one combined "Sovittu" notice instead

  await db.upsertResponse(env.DB, {
    planId: plan.id, memberId: me.id, answers: JSON.stringify(answers), status,
    sentAt: sending ? t : cur?.sent_at, notifyDueAt, now: t,
  });
  await db.recordFirstView(env.DB, plan.id, me.id, t); // an answer (also a Telegram button tap) = opened

  const creator = members.find((m) => m.id === plan.creator_id);
  let confirmed = null;
  if (autoConfirm) {
    const { slot } = inviteParts(body);
    const c = { ...slotSnapshot(slot, body), reply: reply.label, auto: true };
    confirmed = await lockIn(env, origin, exec, { plan, members, confirmed: c, slot, tz: me.tz || env.TZ, onlyIfOpen: true });
    if (confirmed) exec.waitUntil((async () => {
      const msg = await autoConfirmedNotice(env, origin, { plan: confirmed, recipient: creator, responder: me, reply });
      if (await notify(env, creator, msg, { planId: plan.id })) await db.markNotified(env.DB, plan.id, me.id, Date.now());
    })());
  } else if (notifyNow) {
    exec.waitUntil((async () => {
      const msg = await responseNotice(env, origin, {
        kind: sentBefore ? 'resent' : 'sent', plan, body, recipient: creator, responder: me, answers,
      });
      if (await notify(env, creator, msg, { planId: plan.id })) await db.markNotified(env.DB, plan.id, me.id, Date.now());
    })());
  }
  log(sending ? 'send' : 'save', { plan: plan.id, member: me.id, status, sentBefore, autoConfirm, notify: autoConfirm ? 'confirmed' : notifyNow ? 'now' : notifyDueAt ? 'delayed' : 'none' });
  return { status, savedAt: t, answers, confirmed: !!confirmed };
}

export const saveResponse = (ctx, req, id) => writeResponse(ctx, req, id, false);
export const send = (ctx, req, id) => writeResponse(ctx, req, id, true);

// ---------- creator: lock-in ----------

export async function confirm(ctx, req, id) {
  const { plan, isCreator, body } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  const input = await readJson(req, 4096);
  if (!['open', 'confirmed', 'cancelled'].includes(plan.state)) throw new HttpError(409, 'not_published');
  const rows = await db.getResponses(ctx.env.DB, plan.id);
  const resp = rows.find((r) => r.member_id !== plan.creator_id);
  if (plan.state === 'open' && !(resp && (resp.status === 'final' || resp.status === 'updated'))) {
    throw new HttpError(409, 'not_answered');
  }
  const answers = parse(resp?.answers, {});

  const tq = body.questions.find((q) => q.kind === 'time');
  // one of my times, or one she suggested (stored in her answers)
  let slot = tq?.options.find((o) => o.id === input.timeId) || suggestedTimes(answers[tq?.id]).find((o) => o.id === input.timeId);
  if (!slot) throw new HttpError(400, 'invalid', { field: 'timeId' });

  // Rescheduling an invite: it has one time, so the time itself (and place/link) is edited.
  // Same rules as other reschedules: only once locked in (or cancelled); the plan keeps the new time.
  let movedBody = null;
  if (input.slot != null) {
    if (!isInvite(body) || typeof input.slot !== 'object') throw new HttpError(400, 'invalid', { field: 'slot' });
    if (plan.state === 'open') throw new HttpError(409, 'not_confirmed');
    // date/start/end move the invite's one time (also when the locked time was her suggestion);
    // place/link are the invite's (shared) place and link
    const own = tq.options[0];
    const moved = { id: own.id, note: own.note };
    for (const k of ['date', 'start', 'end']) moved[k] = input.slot[k] ?? '';
    const v = validatePlan({ lang: plan.lang, title: plan.title, body: {
      ...body, place: input.slot.place ?? '', link: input.slot.link ?? '', questions: [{ ...tq, options: [moved] }],
    } }, { strict: true });
    movedBody = v.body;
    slot = v.body.questions[0].options[0];
  }

  const aq = body.questions.find((q) => q.role === 'activity');
  let activity = null;
  if (input.activityId) {
    const o = aq && (aq.options.find((x) => x.id === input.activityId) || ownOptions(answers[aq.id]).find((x) => x.id === input.activityId));
    if (!o) throw new HttpError(400, 'invalid', { field: 'activityId' });
    activity = o;
  } else if (input.activityOther) {
    const other = aq && answers[aq.id]?.other;
    if (!other) throw new HttpError(400, 'invalid', { field: 'activityOther' });
    activity = { label: other };
  }

  const reply = chosenReply(body, answers);
  const where = movedBody || body;
  const confirmed = {
    ...slotSnapshot(slot, where),
    activityId: input.activityId || null,
    activityOther: !!input.activityOther,
    activity: activity?.label || '',
    // activity's own place > the time's own place > the plan's shared place
    place: activity?.place || slotPlace(where, slot),
    link: activity?.link || slotLink(where, slot),
    activityNote: activity?.note || '',
    note: richText(input.note, LIMITS.optNote, 'note'),
    ...(reply ? { reply: reply.label } : {}),
  };
  let target = plan;
  if (movedBody) {
    const bodyJson = JSON.stringify(movedBody);
    await db.setPlanBody(ctx.env.DB, plan.id, bodyJson, now());
    target = { ...plan, body: bodyJson };
  }
  const updated = await lockIn(ctx.env, ctx.origin, ctx.exec, { plan: target, members: ctx.members, confirmed, slot, tz: ctx.tz });
  log('confirm', { plan: plan.id, seq: updated.confirm_seq, rescheduled: plan.state === 'confirmed', activity: input.activityId ? 'option' : input.activityOther ? 'other' : 'none', note: !!confirmed.note });
  return json({ plan: planOut(updated), shareUrl: await shareUrl(ctx, plan.id), icsUrl: await icsUrl(ctx.env, ctx.origin, updated, 'c', ctx.me) });
}

/** The lock-in snapshot of a time slot (activity fields empty); place/link fall back to the shared ones. */
function slotSnapshot(slot, body) {
  return {
    timeId: slot.id, activityId: null, activityOther: false,
    date: slot.date, start: slot.start, end: slot.end || null,
    activity: '', place: slotPlace(body, slot), link: slotLink(body, slot),
    slotNote: slot.note || '', activityNote: '', note: '',
  };
}

/** Store a lock-in and DM the other member(s). Used by manual lock-in and invite auto-confirm. */
async function lockIn(env, origin, exec, { plan, members, confirmed, slot, tz, onlyIfOpen = false }) {
  const t = now();
  const seq = await db.confirmPlan(env.DB, {
    id: plan.id, confirmed: JSON.stringify(confirmed), start: slotRange(slot, tz || 'Europe/Helsinki').start, now: t, onlyIfOpen,
  });
  if (seq == null) return null; // auto-confirm lost a race: already locked in
  const updated = { ...plan, state: 'confirmed', confirmed: JSON.stringify(confirmed), confirm_seq: seq, updated_at: t };
  const hookCtx = { env, origin, members, partners: members.filter((m) => m.id !== plan.creator_id) };
  exec.waitUntil(onConfirmed(hookCtx, updated, plan.state === 'confirmed'));
  return updated;
}

/**
 * "Sulje suunnitelma": an open plan that didn't work out → "Ei käynyt" (Menneet ja perutut).
 * Nothing is sent to her; her old Telegram buttons answer "Tähän ei voi enää vastata."
 */
export async function close(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  if (!(await db.endPlan(ctx.env.DB, plan.id, 'closed', now()))) throw new HttpError(409, 'not_open');
  ctx.exec.waitUntil(finishPlanMessages(ctx.env, ctx.origin, plan)); // her plan DM: no answer buttons, "Avaa" stays
  log('close', { plan: plan.id });
  return json({ plan: planOut({ ...plan, state: 'closed' }) });
}

/**
 * "Muuta" on a locked-in plan's reminders: timing and who. Applies from the next cron run;
 * reminders already sent stay sent, and a moment that had already passed is never sent late.
 */
export async function setReminders(ctx, req, id) {
  const { plan, isCreator, body } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  if (plan.state !== 'confirmed') throw new HttpError(409, 'not_confirmed');
  const r = reminderInput(await readJson(req, 512), 'reminders');
  const t = now();
  const bodyJson = JSON.stringify({ ...body, reminders: { ...r, changedAt: t } });
  await db.setPlanBody(ctx.env.DB, plan.id, bodyJson, t);
  log('reminders', { plan: plan.id, at: r.at.join(','), who: r.who });
  const optedOut = (await db.getResponses(ctx.env.DB, plan.id)).filter((x) => x.no_remind).map((x) => x.member_id);
  return json({ reminders: await reminderView(ctx.env, { ...plan, body: bodyJson, optedOut }, ctx.members, ctx.tz) });
}

/**
 * "Ei muistutusta minulle": the answering member skips this plan's reminders, for themselves only
 * (their response row). Reversible. Member-neutral: whoever answers the plan.
 */
export async function remindMe(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  if (isCreator) throw new HttpError(403, 'forbidden');
  if (!['open', 'confirmed'].includes(plan.state)) throw new HttpError(409, 'locked');
  const { off } = await readJson(req, 256);
  if (typeof off !== 'boolean') throw new HttpError(400, 'invalid', { field: 'off' });
  if ((await db.setNoRemind(ctx.env.DB, plan.id, ctx.me.id, off)) == null) throw new HttpError(404, 'not_found');
  log('remind_me', { plan: plan.id, member: ctx.me.id, off });
  const optedOut = (await db.getResponses(ctx.env.DB, plan.id)).filter((x) => x.no_remind).map((x) => x.member_id);
  return json({ myReminders: myReminderView(ctx.env, { ...plan, optedOut }, ctx.members, ctx.me.id, ctx.tz) });
}

export async function cancel(ctx, req, id) {
  const { plan, isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  const seq = await db.cancelPlan(ctx.env.DB, plan.id, now());
  if (seq == null) throw new HttpError(409, 'not_confirmed');
  const updated = { ...plan, state: 'cancelled', confirm_seq: seq };
  ctx.exec.waitUntil(onCancelled(ctx, updated));
  return json({ plan: planOut(updated) });
}
