// Healthchecks.io dead-man's switch: the 2-minute cron pings HC_PING_URL (a secret; production
// only). If the pings stop, Healthchecks alerts. Skipped when the secret isn't set; a failing or
// slow ping never fails the cron. The URL is a secret, so it is never logged.
import { log } from './log.js';

const TIMEOUT_MS = 5000;
const allowed = (u) => /^https:\/\/[^\s/]+\/\S+$/.test(u) || /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\/\S*$/.test(u);

/** ok=false reports a failed run (Healthchecks' "/fail" endpoint). Returns an outcome code. */
export async function pingHealthcheck(env, ok = true, fetchImpl = fetch) {
  const url = String(env.HC_PING_URL || '').trim();
  if (!url) return 'skipped';
  if (!allowed(url)) { log('healthcheck', { ok: false, reason: 'bad_url' }); return 'bad_url'; }
  try {
    const res = await fetchImpl(ok ? url : `${url.replace(/\/+$/, '')}/fail`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    log('healthcheck', { ok: res.ok, run: ok ? 'ok' : 'fail', status: res.status });
    return res.ok ? 'pinged' : 'http_error';
  } catch (e) {
    log('healthcheck', { ok: false, run: ok ? 'ok' : 'fail', reason: e?.name === 'TimeoutError' ? 'timeout' : 'network' });
    return 'error';
  }
}
