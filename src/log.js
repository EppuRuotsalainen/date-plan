// Structured, privacy-safe logs for Workers Logs: one JSON line per event with the event type,
// ids (plan / member) and outcomes only. Never full URLs, tokens, plan text, answers or names.
// (Request/invocation logs are off in wrangler.jsonc because request paths can carry tokens.)

/** Removes anything that could carry a secret or personal text from an error message. */
export function scrub(s) {
  return String(s ?? '')
    .replace(/https?:\/\/\S+/g, '<url>')
    .replace(/\bbot\d+:[A-Za-z0-9_-]+/g, '<bot-token>')
    .replace(/\b[vci]1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, '<token>')
    .replace(/\b(gho|ghp|sk)_[A-Za-z0-9]+/g, '<secret>')
    .slice(0, 200);
}

/** One event. fields: ids (plan, member), outcomes (ok, reason, status…), counts, booleans. */
export function log(ev, fields = {}) {
  console.log(JSON.stringify({ ev, ...fields }));
}

/** An unexpected error: where it happened, its class and a scrubbed message. */
export function logError(where, e) {
  console.error(JSON.stringify({ ev: 'error', where, name: e?.name || 'Error', msg: scrub(e?.message ?? e) }));
}

/**
 * Telegram Bot API outcome as a fixed code (never Telegram's free-text description, which can
 * quote parts of the message). blocked = the user blocked the bot or deleted their account.
 */
export function tgReason(data) {
  if (data?.ok) return null;
  if (!data) return 'no_response';
  const d = String(data.description || '');
  if (data.error_code === 403 && /blocked|deactivated|kicked/i.test(d)) return 'blocked';
  if (data.error_code === 403) return 'forbidden';
  if (/chat not found/i.test(d)) return 'chat_not_found';
  if (/message is not modified/i.test(d)) return 'not_modified';
  if (data.error_code === 429) return 'rate_limited';
  return `error_${Number(data.error_code) || 0}`;
}
