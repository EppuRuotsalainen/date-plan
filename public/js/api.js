// JSON API client. The member token travels only in the Authorization header,
// never in the request URL. Inside Telegram the verified initData is sent instead.
let auth = {};
export const setAuth = (a) => { auth = a || {}; };

export class ApiError extends Error {
  constructor(status, code, data) { super(code); this.status = status; this.code = code; this.data = data; }
}

export async function api(method, path, body) {
  const headers = {};
  if (auth.token) headers.authorization = `Bearer ${auth.token}`;
  else if (auth.initData) headers['x-tg-init-data'] = auth.initData;
  if (body !== undefined) headers['content-type'] = 'application/json';
  let res;
  try {
    res = await fetch(path, {
      method, headers, cache: 'no-store', credentials: 'omit', keepalive: method !== 'GET',
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new ApiError(0, 'network');
  }
  let data = null;
  try { data = await res.json(); } catch { /* Cloudflare limit pages are HTML */ }
  if (!res.ok) {
    const code = data?.error || (res.status === 429 ? 'rate_limited' : res.status >= 500 || !data ? 'unavailable' : 'generic');
    throw new ApiError(res.status, code, data);
  }
  return data;
}

/** Translate an ApiError to a user-facing message. */
export function errorText(t, e) {
  const code = e?.code || 'generic';
  const key = 'err.' + code;
  const msg = t(key);
  return msg === key ? t('err.generic') : msg;
}
