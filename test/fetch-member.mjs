// fetch() for member-authenticated test requests that outlasts the per-member rate limit.
// The whole suite sends ~150 requests as the admin in about a minute, over RL_MEMBER (120/60 s),
// so whether it hits the limit depends on where the minute falls. Local (Miniflare) windows are
// aligned to the wall clock: on 429 "rate_limited", wait for the next minute and retry once. The
// limit is checked before any side effect, so retrying is safe. Only zz-ratelimit tests the limit
// itself, with plain fetch().
export async function fetchMember(url, init) {
  const res = await fetch(url, init);
  if (res.status !== 429) return res;
  const body = await res.clone().json().catch(() => null);
  if (body?.error !== 'rate_limited') return res;
  const wait = 60000 - (Date.now() % 60000) + 250;
  const note = `member rate limit reached; waiting ${Math.ceil(wait / 1000)} s for a fresh window`;
  // In GitHub Actions, an annotation on the run; locally, a plain log line.
  console.log(process.env.GITHUB_ACTIONS === 'true' ? `::notice title=Rate limit wait::${note}` : `# ${note}`);
  await new Promise((r) => setTimeout(r, wait));
  return fetch(url, init);
}
