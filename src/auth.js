// Request authentication: link token (Authorization: Bearer) or Telegram Mini App initData.
// Order: cheap format/HMAC check → rate limit → D1 lookup. Invalid credentials never reach D1.
import { verifyToken, hmac, safeEqual } from './token.js';
import { HttpError } from './http.js';
import * as db from './db.js';

const INIT_DATA_MAX_AGE_S = 24 * 3600;
const hex = (bytes) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');

/**
 * Verify Telegram WebApp initData (https://core.telegram.org/bots/webapps#validating-data-received-via-the-mini-app).
 * Returns { user, startParam, authDate } or null.
 */
export async function verifyInitData(initData, botToken, nowMs = Date.now()) {
  if (!botToken || typeof initData !== 'string' || initData.length > 4096) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-f]{64}$/.test(hash)) return null;
  params.delete('hash');
  const dataCheck = [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  const secret = await hmac('WebAppData', botToken);
  const calc = hex(await hmac(secret, dataCheck));
  const te = new TextEncoder();
  if (!safeEqual(te.encode(calc), te.encode(hash))) return null;
  const authDate = Number(params.get('auth_date'));
  if (!authDate || nowMs / 1000 - authDate > INIT_DATA_MAX_AGE_S) return null;
  let user;
  try { user = JSON.parse(params.get('user') || 'null'); } catch { return null; }
  if (!user || !Number.isSafeInteger(user.id)) return null;
  return { user, startParam: params.get('start_param') || null, authDate };
}

/** Rate limit; uses the Workers binding, or a small D1 window counter if the binding is missing. */
export async function rateLimit(env, name, key, { allowD1 = true } = {}) {
  const rl = env[name];
  if (rl && typeof rl.limit === 'function') {
    const { success } = await rl.limit({ key });
    if (!success) throw new HttpError(429, 'rate_limited');
    return;
  }
  if (!allowD1) return;
  const limit = name === 'RL_IP' ? 20 : 120;
  const win = Math.floor(Date.now() / 60000);
  const row = await env.DB.prepare(
    `INSERT INTO rate_limits (key, win, count) VALUES (?1, ?2, 1)
     ON CONFLICT(key) DO UPDATE SET count = CASE WHEN win = ?2 THEN count + 1 ELSE 1 END, win = ?2
     RETURNING count`,
  ).bind(`${name}:${key}`, win).first();
  if (row && row.count > limit) throw new HttpError(429, 'rate_limited');
}

async function reject(env, req) {
  // IP limiter for failed auth: binding only, so bad tokens never cause D1 traffic.
  const ip = req.headers.get('cf-connecting-ip') || 'local';
  await rateLimit(env, 'RL_IP', ip, { allowD1: false });
  throw new HttpError(401, 'unauthorized');
}

export async function authenticate(req, env) {
  const authz = req.headers.get('authorization') || '';
  const initData = req.headers.get('x-tg-init-data');
  let claim = null, tg = null;

  if (authz.startsWith('Bearer ')) claim = await verifyToken(env.TOKEN_SECRET, authz.slice(7).trim());
  else if (initData) tg = await verifyInitData(initData, env.TG_BOT_TOKEN);
  if (!claim && !tg) return reject(env, req);

  await rateLimit(env, 'RL_MEMBER', claim ? 'm:' + claim.memberId : 'tg:' + tg.user.id);

  const members = claim
    ? await db.pairMembersById(env.DB, claim.memberId)
    : await db.pairMembersByTg(env.DB, tg.user.id);
  const me = members.find((m) => (claim ? m.id === claim.memberId : m.tg_user_id === tg.user.id));
  if (!me || (claim && me.token_ver !== claim.ver)) return reject(env, req);

  return {
    env,
    me,
    members,
    partners: members.filter((m) => m.id !== me.id),
    pairId: me.pair_id,
    tz: me.tz || env.TZ || 'Europe/Helsinki',
    scope: claim ? claim.scope : '*',
    via: claim ? 'link' : 'telegram',
    tg,
  };
}
