// Calendar files served by the Worker: GET /ics/<token>.ics (inline, so phones show "Add to Calendar").
// Order: per-IP limit (binding only) → token format + HMAC → D1. The token only grants this one file.
// Revocation: member copies follow the member's token_ver, the public copy the plan's shareVer.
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
// 'deleted': a tombstone of a deleted locked-in plan; its file cancels the event until it's purged
const LOCKED = new Set(['confirmed', 'cancelled', 'deleted']);

/** Public copy: what the public card shows (time, place, link, activity); no notes, no names. */
export const publicConfirmed = (c) => ({ date: c.date, start: c.start, end: c.end, place: c.place || '', link: c.link || '', activity: c.activity || '' });

/**
 * URL of a locked plan's calendar file. kind: 'c' creator, 'a' answerer, 'p' public card.
 * The version is the member's token_ver for 'c'/'a' ("Uusi linkki" for that member revokes it)
 * and the plan's shareVer for 'p' ("Uusi jakolinkki" revokes it). member: whose copy ('c'/'a').
 */
export async function icsUrl(env, origin, plan, kind, member = null) {
  const ver = kind === 'p' ? shareVerOf(parse(plan.body, {})) : (member?.token_ver || 1);
  return `${baseUrl(env, origin)}/ics/${await signIcsToken(env.TOKEN_SECRET, { planId: plan.id, ver, kind })}.ics`;
}

/**
 * The calendar landing page (static /cal) for a calendar file: the token rides in the fragment, so
 * it reaches the server only with the browser's own /ics request. Used where another app hands the
 * link to the browser (bot URL button, Mini App openLink): iOS then shows the single-event preview.
 */
export const calPageUrl = (icsLink, lang, bot = '') => {
  const u = new URL(icsLink);
  const token = ICS_PATH.exec(u.pathname)[1];
  return `${u.origin}/cal#t=${token}&l=${lang === 'en' ? 'en' : 'fi'}${bot ? `&b=${bot}` : ''}`;
};

export async function icsFile(req, env, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw new HttpError(405, 'method_not_allowed');
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  await rateLimit(env, 'RL_IP', 'ics:' + ip, { allowD1: false });
  const m = ICS_PATH.exec(pathname);
  const claim = m && await verifyIcsToken(env.TOKEN_SECRET, m[1]);
  if (!claim) throw new HttpError(404, 'not_found');
  const plan = await db.getPlan(env.DB, claim.planId);
  const c = plan && parse(plan.confirmed);
  if (!plan || !LOCKED.has(plan.state) || !c) throw new HttpError(404, 'not_found');

  const t = tFor(plan.lang);
  let confirmed = publicConfirmed(c), partnerName = '';
  if (claim.kind === 'p') {
    if (claim.ver !== shareVerOf(parse(plan.body, {}))) throw new HttpError(404, 'not_found'); // "Uusi jakolinkki"
  } else {
    // member copy: whose it is follows from the kind (creator / the other member); its version is
    // that member's token_ver, so "Uusi linkki" for the member revokes it
    const members = await db.pairMembersByPair(env.DB, plan.pair_id);
    const creator = members.find((x) => x.id === plan.creator_id);
    const answerer = members.find((x) => x.id !== plan.creator_id);
    const owner = claim.kind === 'c' ? creator : answerer;
    if (!owner || claim.ver !== owner.token_ver) throw new HttpError(404, 'not_found');
    confirmed = c; // notes included
    partnerName = (claim.kind === 'c' ? answerer : creator)?.name || '';
  }
  const ics = buildIcs({
    t, planId: plan.id, title: plan.title, confirmed, seq: plan.confirm_seq, tz: env.TZ || 'Europe/Helsinki',
    partnerName, cancelled: plan.state === 'cancelled' || plan.state === 'deleted',
  });
  return new Response(req.method === 'HEAD' ? null : ics, {
    headers: {
      ...SECURITY_HEADERS,
      'content-type': 'text/calendar; charset=utf-8',
      'content-disposition': `inline; filename="${icsFileName(t, plan.title)}"`,
    },
  });
}
