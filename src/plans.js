// Plan, response, send and lock-in handlers.
// "creator" / "answerer" is decided per plan from creator_id — never from the token.
import { HttpError, json, readJson } from './http.js';
import { validatePlan, validateAnswers, str, LIMITS } from './validate.js';
import { derivedStatus, cleanBody, pastIssues } from '../public/js/shared/plan.js';
import { tFor } from './i18n.js';
import { slotRange } from '../public/js/shared/fmt.js';
import { randomId } from './token.js';
import { notify } from './notify/index.js';
import { responseNotice, planLink } from './messages.js';
import * as db from './db.js';
import { onPublished, onConfirmed, onCancelled } from './telegram/hooks.js';

const UPDATE_DELAY_MS = 2 * 60 * 1000;   // "updated" notification after ~2 min of inactivity
const SEND_COALESCE_MS = 60 * 1000;      // repeated Sends within a minute → one delayed notice

const now = () => Date.now();
const parse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };

export async function loadPlan(ctx, id) {
  const plan = await db.getPlan(ctx.env.DB, id);
  if (!plan || plan.pair_id !== ctx.pairId) throw new HttpError(404, 'not_found');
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

// ---------- read ----------

export async function list(ctx) {
  const rows = await db.listPlans(ctx.env.DB, ctx.pairId, ctx.me.id);
  const items = rows
    .filter((r) => ctx.scope === '*' || r.id === ctx.scope)
    .map((r) => ({
      id: r.id,
      title: r.title,
      lang: r.lang,
      isCreator: r.creator_id === ctx.me.id,
      state: r.state,
      status: derivedStatus(r.state, r.r_status, !!r.r_has_answers, !!r.ready),
      ready: !!r.ready,
      issues: r.draft_body && r.creator_id === ctx.me.id ? issueSummary(parse(r.draft_body, {}), ctx.tz) : undefined,
      answerBy: r.answer_by,
      confirmed: parse(r.confirmed),
      sentAt: r.r_sent_at,
      updatedAt: Math.max(r.updated_at, r.r_updated_at || 0),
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
  } else {
    const mine = rows.find((r) => r.member_id === ctx.me.id);
    out.myResponse = mine ? responseOut(mine, ctx.members) : { answers: {}, status: 'in_progress' };
    out.status = derivedStatus(plan.state, mine?.status, mine && mine.answers !== '{}');
  }
  return json(out);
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

export async function remove(ctx, req, id) {
  const { isCreator } = await loadPlan(ctx, id);
  requireCreator(isCreator);
  await db.deletePlan(ctx.env.DB, id);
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
  const answers = validateAnswers(body, input);
  const rows = await db.getResponses(env.DB, plan.id);
  const cur = rows.find((r) => r.member_id === me.id);
  const t = now();
  const wasSent = cur && (cur.status === 'final' || cur.status === 'updated');
  const sentBefore = !!cur?.sent_at; // a repeat Send → "päivitti vastauksensa", not a second "vastasi"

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

  await db.upsertResponse(env.DB, {
    planId: plan.id, memberId: me.id, answers: JSON.stringify(answers), status,
    sentAt: sending ? t : cur?.sent_at, notifyDueAt, now: t,
  });

  if (notifyNow) {
    const creator = members.find((m) => m.id === plan.creator_id);
    exec.waitUntil((async () => {
      const msg = await responseNotice(env, origin, {
        kind: sentBefore ? 'resent' : 'sent', plan, body, recipient: creator, responder: me, answers,
      });
      if (await notify(env, creator, msg)) await db.markNotified(env.DB, plan.id, me.id, Date.now());
    })());
  }
  console.log(JSON.stringify({ ev: sending ? 'send' : 'save', plan: plan.id, status, sentBefore, notify: notifyNow ? 'now' : notifyDueAt ? 'delayed' : 'none' }));
  return { status, savedAt: t, answers };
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
  const slot = tq?.options.find((o) => o.id === input.timeId);
  if (!slot) throw new HttpError(400, 'invalid', { field: 'timeId' });

  const aq = body.questions.find((q) => q.role === 'activity');
  let activity = null;
  if (input.activityId) {
    const o = aq?.options.find((x) => x.id === input.activityId);
    if (!o) throw new HttpError(400, 'invalid', { field: 'activityId' });
    activity = o;
  } else if (input.activityOther) {
    const other = aq && answers[aq.id]?.other;
    if (!other) throw new HttpError(400, 'invalid', { field: 'activityOther' });
    activity = { label: other };
  }

  const confirmed = {
    timeId: slot.id,
    activityId: input.activityId || null,
    activityOther: !!input.activityOther,
    date: slot.date, start: slot.start, end: slot.end || null,
    activity: activity?.label || '',
    place: activity?.place || slot.place || '',
    link: activity?.link || slot.link || '',
    slotNote: slot.note || '',
    activityNote: activity?.note || '',
    note: str(input.note, LIMITS.optNote, 'note', { multiline: true }),
  };
  const t = now();
  const seq = await db.confirmPlan(ctx.env.DB, {
    id: plan.id, confirmed: JSON.stringify(confirmed), start: slotRange(slot, ctx.tz).start, now: t,
  });
  console.log(JSON.stringify({ ev: 'confirm', plan: plan.id, seq, rescheduled: plan.state === 'confirmed', timeId: slot.id, activity: input.activityId ? 'option' : input.activityOther ? 'other' : 'none', note: !!confirmed.note }));
  const updated = { ...plan, state: 'confirmed', confirmed: JSON.stringify(confirmed), confirm_seq: seq, updated_at: t };
  ctx.exec.waitUntil(onConfirmed(ctx, updated, plan.state === 'confirmed'));
  return json({ plan: planOut(updated), shareUrl: await shareUrl(ctx, plan.id) });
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
