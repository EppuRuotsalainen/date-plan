// Public read-only "Sovittu!" card for a locked plan: GET /api/card with header X-Card-Token.
// No member identity. Order: per-IP limit (binding only) → token format + HMAC → one D1 read.
// The response has only the card fields below (incl. the locked activity); never answers, notes,
// names or other plans.
import { HttpError, json, readJson } from './http.js';
import { rateLimit } from './auth.js';
import { verifyCardToken, signCardToken } from './token.js';
import { baseUrl } from './messages.js';
import * as db from './db.js';
import { icsUrl, shareVerOf } from './ics.js';

const parse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
// 'deleted': a tombstone (a deleted locked-in plan): its card shows as cancelled until it's purged,
// then the link is simply unknown (the neutral invalid-link page)
const LOCKED = new Set(['confirmed', 'cancelled', 'deleted']);

export async function publicCard(req, env) {
  if (req.method !== 'GET') throw new HttpError(405, 'method_not_allowed');
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  await rateLimit(env, 'RL_IP', 'card:' + ip, { allowD1: false });
  const claim = await verifyCardToken(env.TOKEN_SECRET, req.headers.get('x-card-token') || '');
  if (!claim) throw new HttpError(404, 'not_found');
  const plan = await db.getPlan(env.DB, claim.planId);
  const c = plan && parse(plan.confirmed);
  if (!plan || !LOCKED.has(plan.state) || !c || claim.ver !== shareVerOf(parse(plan.body, {}))) {
    throw new HttpError(404, 'not_found'); // unknown, never locked, or revoked: all look the same
  }
  const card = {
    id: plan.id, lang: plan.lang, title: plan.title, state: plan.state === 'deleted' ? 'cancelled' : plan.state,
    date: c.date, start: c.start, end: c.end || null, seq: plan.confirm_seq, tz: env.TZ || 'Europe/Helsinki',
  };
  if (plan.state === 'confirmed') { // a cancelled card stays neutral
    card.place = c.place || '';
    card.link = c.link || '';
    if (c.activity) card.activity = c.activity; // the locked-in activity, e.g. "Sauna ja uinti"
    card.icsUrl = await icsUrl(env, new URL(req.url).origin, plan, 'p'); // public calendar file
  }
  return json({ card });
}

/** Creator: the public card link of a locked plan; { rotate: true } revokes the old one first. */
export async function cardLink(ctx, req, id) {
  const plan = await db.getPlan(ctx.env.DB, id);
  if (!plan || plan.pair_id !== ctx.pairId || plan.state === 'deleted' || (ctx.scope !== '*' && ctx.scope !== id)) throw new HttpError(404, 'not_found');
  if (plan.creator_id !== ctx.me.id) throw new HttpError(403, 'forbidden');
  if (!LOCKED.has(plan.state)) throw new HttpError(409, 'not_confirmed');
  const { rotate } = await readJson(req, 256);
  const ver = rotate === true ? await db.bumpShareVer(ctx.env.DB, id, Date.now()) : shareVerOf(parse(plan.body, {}));
  const tok = await signCardToken(ctx.env.TOKEN_SECRET, { planId: id, ver });
  return json({ url: `${baseUrl(ctx.env, ctx.origin)}/#c=${tok}`, rotated: rotate === true });
}
