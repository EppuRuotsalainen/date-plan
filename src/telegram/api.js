// Minimal Telegram Bot API client.
import { log, tgReason } from '../log.js';
// TG_API_BASE may point to a local mock (tests only); anything other than localhost is ignored
// so a misconfiguration can never send the bot token to a third party.
function base(env) {
  const b = env.TG_API_BASE;
  if (b && /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(b)) return b;
  return 'https://api.telegram.org';
}

export async function tg(env, method, payload) {
  if (!env.TG_BOT_TOKEN) return null;
  const res = await fetch(`${base(env)}/bot${env.TG_BOT_TOKEN}/${method}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => null);
  if (!data?.ok) log('tg_api_error', { method, status: res.status, reason: tgReason(data) });
  return data;
}

/** multipart upload (sendDocument with an in-memory file) */
export async function tgUpload(env, method, fields, fileField, filename, content, type) {
  if (!env.TG_BOT_TOKEN) return null;
  const form = new FormData();
  for (const [k, v] of Object.entries(fields)) if (v != null) form.append(k, typeof v === 'string' ? v : JSON.stringify(v));
  form.append(fileField, new Blob([content], { type }), filename);
  const res = await fetch(`${base(env)}/bot${env.TG_BOT_TOKEN}/${method}`, { method: 'POST', body: form });
  const data = await res.json().catch(() => null);
  if (!data?.ok) log('tg_api_error', { method, status: res.status, reason: tgReason(data) });
  return data;
}
