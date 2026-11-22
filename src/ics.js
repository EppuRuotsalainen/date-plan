// Calendar files served by the Worker: GET /ics/<token>.ics (inline, so phones show "Add to Calendar").
// Order: per-IP limit (binding only) → token format + HMAC → D1. The token only grants this one file.
import { HttpError, SECURITY_HEADERS } from './http.js';
import { rateLimit } from './auth.js';
import { verifyIcsToken, signIcsToken } from './token.js';
import { baseUrl } from './messages.js';
import { tFor } from './i18n.js';
import { buildIcs, icsFileName } from '../public/js/shared/ics.js';
import * as db from './db.js';

/** The plan's current share version (revoke = +1); plans that never had one are at 1. */
export const shareVerOf = (body) => (Number.isInteger(body?.shareVer) && body.shareVer > 0 ? body.shareVer : 1);
const parse = (s, d = null) => { try { return s ? JSON.parse(s) : d; } catch { return d; } };
export const ICS_PATH = /^\/ics\/(i1\.[A-Za-z0-9_-]{8,60}\.[A-Za-z0-9_-]{22})\.ics$/;
const LOCKED = new Set(['confirmed', 'cancelled']);

/** Public copy: what the public card shows (time, place, link, activity); no notes, no names. */
export const publicConfirmed = (c) => ({ date: c.date, start: c.start, end: c.end, place: c.place || '', link: c.link || '', activity: c.activity || '' });

/** URL of a locked plan's calendar file. kind: 'c' creator, 'a' answerer, 'p' public card. */
export async function icsUrl(env, origin, plan, kind) {
  const ver = shareVerOf(parse(plan.body, {}));
  return `${baseUrl(env, origin)}/ics/${await signIcsToken(env.TOKEN_SECRET, { planId: plan.id, ver, kind })}.ics`;
}

export async function icsFile(req, env, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  await rateLimit(env, 'RL_IP', 'ics:' + ip, { allowD1: false });
  const m = ICS_PATH.exec(pathname);
  const claim = m && await verifyIcsToken(env.TOKEN_SECRET, m[1]);
  if (!claim) throw new HttpError(404, 'not_found');
  const plan = await db.getPlan(env.DB, claim.planId);
  const c = plan && parse(plan.confirmed);
  if (!plan || !LOCKED.has(plan.state) || !c || claim.ver !== shareVerOf(parse(plan.body, {}))) throw new HttpError(404, 'not_found');

  const t = tFor(plan.lang);
  let confirmed = publicConfirmed(c), partnerName = '';
  if (claim.kind !== 'p') {
    confirmed = c; // member copy: notes included
    const members = await db.pairMembersByPair(env.DB, plan.pair_id);
    const other = claim.kind === 'c' ? members.find((x) => x.id !== plan.creator_id) : members.find((x) => x.id === plan.creator_id);
    partnerName = other?.name || '';
  }
  const ics = buildIcs({
    t, planId: plan.id, title: plan.title, confirmed, seq: plan.confirm_seq, tz: env.TZ || 'Europe/Helsinki',
    partnerName, cancelled: plan.state === 'cancelled',
  });
  return new Response(req.method === 'HEAD' ? null : ics, {
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `inline; filename="${icsFileName(t, plan.title)}"`,
    },
  });
}
