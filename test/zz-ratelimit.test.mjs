// Runs last: the burst would otherwise throttle the other suites for a minute.
// API + security tests against a running `wrangler dev` (no extra dependencies).
//
//   terminal 1: node test/mock-telegram.mjs
//   terminal 2: npx wrangler dev --test-scheduled --var TG_BOT_TOKEN:123456:test-token
//   terminal 3: npm test
//
// Needs the local DB initialised (npm run db:migrate:local && npm run setup:local).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const MOCK = process.env.MOCK || 'http://127.0.0.1:8789';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const SECRET = vars.TOKEN_SECRET;
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
const members = d1('SELECT id, name, token_ver, can_propose FROM members ORDER BY is_admin DESC, created_at');
const [eppu, sam] = members;
const tokens = {
  eppu: await signToken(SECRET, { memberId: eppu.id, ver: eppu.token_ver }),
  sam: await signToken(SECRET, { memberId: sam.id, ver: sam.token_ver }),
};

async function call(method, path, { token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined && !raw) h['content-type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
  let data = null;
  try { data = await res.json(); } catch { /* not json */ }
  return { status: res.status, data, headers: res.headers };
}
const plan = (over = {}) => ({
  lang: 'fi', title: 'Testitreffit',
  body: {
    note: '', answerBy: '',
    questions: [
      { id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', start: '18:00' }, { id: 's2', date: '2026-12-05', start: '12:00', end: '14:00' }] },
      { id: 'a1', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Leffa' }, { id: 'o2', label: 'Sauna' }] },
    ],
  },
  ...over,
});
async function published() {
  const c = await call('POST', '/api/plans', { token: tokens.eppu, body: plan() });
  const p = await call('POST', `/api/plans/${c.data.plan.id}/publish`, { token: tokens.eppu, body: {} });
  return { id: c.data.plan.id, shareToken: new URLSearchParams(p.data.shareUrl.split('#')[1]).get('k') };
}

test('per-member rate limit kicks in (429)', async () => {
  await notAtMinuteEnd();
  const results = await Promise.all(Array.from({ length: 140 }, () => call('GET', '/api/me', { token: tokens.eppu })));
  assert.ok(results.some((r) => r.status === 429), 'expected at least one 429');
});

/** Local rate-limit windows are whole wall-clock minutes: start a burst early in one, so it isn't split. */
async function notAtMinuteEnd(spareMs = 8000) {
  const left = 60000 - (Date.now() % 60000);
  if (left < spareMs) await new Promise((r) => setTimeout(r, left + 200));
}

// Public card and calendar file endpoints: per-IP limit (binding only, never D1), before the token check.
test('per-IP rate limit on the public card and calendar file endpoints', async () => {
  for (const [path, headers] of [['/api/card', { 'x-card-token': 'c1.bad.token' }], ['/ics/i1.bad.token.ics', {}]]) {
    await notAtMinuteEnd();
    const statuses = [];
    for (let i = 0; i < 25; i++) statuses.push((await fetch(BASE + path, { headers })).status);
    assert.ok(statuses.includes(429), `${path}: limited after ~20 requests a minute`);
    assert.ok(statuses.every((x) => x === 404 || x === 429), `${path}: bad tokens are 404, then 429`);
  }
});
