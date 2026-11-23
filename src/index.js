// Worker entry: JSON API (/api/*), Telegram webhook (/tg/webhook) and cron.
// Static files in /public are served by Cloudflare directly and never reach this code.
import { HttpError, json } from './http.js';
import { authenticate } from './auth.js';
import * as plans from './plans.js';
import * as me from './me.js';
import { runCron } from './cron.js';
import { handleWebhook } from './telegram/webhook.js';
import { logError } from './log.js';
import * as tgRoutes from './telegram/routes.js';
import * as card from './card.js';
import { icsFile } from './ics.js';

const PID = '([A-Za-z0-9]{12})';
const MID = '([A-Za-z0-9]{8,24})';
const ROUTES = [
  ['GET', '/api/me', me.getMe],
  ['PATCH', '/api/me', me.patchMe],
  ['POST', `/api/members/${MID}/link`, me.memberLink],
  ['GET', '/api/plans', plans.list],
  ['POST', '/api/plans', plans.create],
  ['GET', `/api/plans/${PID}`, plans.get],
  ['PUT', `/api/plans/${PID}`, plans.update],
  ['DELETE', `/api/plans/${PID}`, plans.remove],
  ['POST', `/api/plans/${PID}/publish`, plans.publish],
  ['POST', `/api/plans/${PID}/ready`, plans.setReady],
  ['GET', `/api/plans/${PID}/share`, plans.share],
  ['POST', `/api/plans/${PID}/card-link`, card.cardLink],
  ['PUT', `/api/plans/${PID}/response`, plans.saveResponse],
  ['POST', `/api/plans/${PID}/send`, plans.send],
  ['POST', `/api/plans/${PID}/confirm`, plans.confirm],
  ['POST', `/api/plans/${PID}/cancel`, plans.cancel],
  ['POST', `/api/plans/${PID}/close`, plans.close],
  ['PUT', `/api/plans/${PID}/reminders`, plans.setReminders],
  ['PUT', `/api/plans/${PID}/remind-me`, plans.remindMe],
  ['POST', `/api/plans/${PID}/ics-to-chat`, tgRoutes.icsToChat],
  ['POST', '/api/invites', tgRoutes.createInvite],
].map(([method, path, handler]) => [method, new RegExp(`^${path}$`), handler]);

function match(method, pathname) {
  let pathMatched = false;
  for (const [m, re, handler] of ROUTES) {
    const r = re.exec(pathname);
    if (!r) continue;
    pathMatched = true;
    if (m === method) return { handler, params: r.slice(1) };
  }
  throw new HttpError(pathMatched ? 405 : 404, pathMatched ? 'method_not_allowed' : 'not_found');
}

function isD1Error(e) {
  return /D1_|SQLITE|database/i.test(String(e?.message || ''));
}

export default {
  async fetch(req, env, exec) {
    const url = new URL(req.url);
    try {
      if (url.pathname === '/tg/webhook') return await handleWebhook(req, env, exec, url);
      if (url.pathname.startsWith('/ics/')) return await icsFile(req, env, url.pathname); // calendar file, token in path
      if (!url.pathname.startsWith('/api/')) return json({ error: 'not_found' }, 404);
      if (url.pathname === '/api/card') return await card.publicCard(req, env); // public, no member auth
      const { handler, params } = match(req.method, url.pathname);
      const ctx = await authenticate(req, env);
      ctx.exec = exec;
      ctx.origin = url.origin;
      return await handler(ctx, req, ...params);
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.code, ...(e.extra || {}) }, e.status);
      logError('unhandled', e);
      if (isD1Error(e)) return json({ error: 'unavailable' }, 503);
      return json({ error: 'server' }, 500);
    }
  },

  async scheduled(event, env, exec) {
    exec.waitUntil(runCron(event, env));
  },
};
