// Public read-only card links (#c=…, GET /api/card) against a running `wrangler dev`.
// The card token has no member identity: it must not read answers, other plans or act as anyone,
// and it must stop working after "Uusi jakolinkki" (revoke).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken, signCardToken } from '../src/token.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const SECRET = vars.TOKEN_SECRET;
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
// Own pair (same names, so the "no names in the card" check stays meaningful): these tests then
// don't use up the main members' per-member rate limit or plan cap that the other test files need.
// Not admins and created "last", so the other test files (first admin + first member) still get
// the real pair.
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairCardTest', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('cardTestEppu', 'pairCardTest', 'Eppu', 1, 0, 9000000000000), ('cardTestSam', 'pairCardTest', 'Sam', 0, 0, 9000000000001);
    DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairCardTest');
    DELETE FROM plans WHERE pair_id = 'pairCardTest';`);
const EPPU = await signToken(SECRET, { memberId: 'cardTestEppu', ver: 1 });
const SAM = await signToken(SECRET, { memberId: 'cardTestSam', ver: 1 });

async function call(method, path, { token, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined) h['content-type'] = 'application/json';
  const res = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, data, text, headers: res.headers };
}
const card = (tok) => call('GET', '/api/card', { headers: { 'x-card-token': tok } });
const tokenOf = (url) => new URLSearchParams(url.split('#')[1]).get('c');
const CARD_KEYS = ['activity', 'date', 'end', 'id', 'lang', 'link', 'place', 'seq', 'start', 'state', 'title', 'tz'];
const SECRETS = ['Pyyhkeet mukaan', 'Sauna tai jotain muuta?', 'Ota uikkarit', 'Eppu', 'Sam'];

async function lockedPlan() {
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Saunailta', body: {
    note: 'Ota uikkarit', answerBy: '', place: 'Allas Sea Pool', link: 'https://example.com/allas', questions: [
      { id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-05', start: '18:00', end: '21:00', note: 'Ota uikkarit' }] },
      { id: 'a1', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Sauna' }] }] } } });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  await call('POST', `/api/plans/${id}/send`, { token: SAM, body: { answers: { t1: { slots: { s1: 'yes' } }, a1: { sel: ['o1'], other: 'Sauna tai jotain muuta?' } } } });
  await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', activityId: 'o1', note: 'Pyyhkeet mukaan' } });
  return id;
}

let id, tok;
test('only the creator gets a card link, and only for a locked plan', async () => {
  id = await lockedPlan();
  assert.equal((await call('POST', `/api/plans/${id}/card-link`, { token: SAM, body: {} })).status, 403);
  assert.equal((await call('POST', `/api/plans/${id}/card-link`, { body: {} })).status, 401);
  const open = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Auki', body: { note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-05', start: '18:00' }] }] } } });
  await call('POST', `/api/plans/${open.data.plan.id}/publish`, { token: EPPU, body: {} });
  assert.equal((await call('POST', `/api/plans/${open.data.plan.id}/card-link`, { token: EPPU, body: {} })).status, 409, 'open plan: no public card');
  const r = await call('POST', `/api/plans/${id}/card-link`, { token: EPPU, body: {} });
  assert.equal(r.status, 200);
  assert.match(r.data.url, /\/#c=c1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}$/);
  assert.ok(!r.data.url.includes('k='), 'no member token in the link');
  tok = tokenOf(r.data.url);
  assert.equal(tokenOf((await call('POST', `/api/plans/${id}/card-link`, { token: EPPU, body: {} })).data.url), tok, 'same link until revoked');
});

test('the card endpoint returns only the card fields (no answers, notes, names)', async () => {
  const r = await card(tok);
  assert.equal(r.status, 200);
  assert.deepEqual(Object.keys(r.data), ['card']);
  assert.deepEqual(Object.keys(r.data.card).sort(), CARD_KEYS);
  assert.deepEqual(r.data.card, { id, lang: 'fi', title: 'Saunailta', state: 'confirmed', date: '2026-12-05', start: '18:00', end: '21:00', seq: 1, tz: 'Europe/Helsinki', place: 'Allas Sea Pool', link: 'https://example.com/allas', activity: 'Sauna' });
  for (const s of SECRETS) assert.ok(!r.text.includes(s), `response must not contain "${s}"`);
  assert.match(r.headers.get('x-robots-tag') || '', /noindex/);
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.equal((await call('POST', '/api/card', { headers: { 'x-card-token': tok }, body: {} })).status, 405);
});

test('the card token is not a member credential and opens nothing else', async () => {
  for (const path of ['/api/me', '/api/plans', `/api/plans/${id}`]) {
    assert.equal((await call('GET', path, { token: tok })).status, 401, `${path} with the card token as Bearer`);
  }
  assert.equal((await call('POST', `/api/plans/${id}/send`, { token: tok, body: { answers: {} } })).status, 401);
  assert.equal((await call('POST', `/api/plans/${id}/cancel`, { token: tok, body: {} })).status, 401);
  // a member token in the card header, a forged/tampered card token, another plan's id
  assert.equal((await card(EPPU)).status, 404);
  assert.equal((await card(await signCardToken('x'.repeat(40), { planId: id, ver: 1 }))).status, 404, 'wrong secret');
  const [, p, mac] = tok.split('.');
  const other = await lockedPlan();
  const forged = `c1.${Buffer.from(`${other}:1`).toString('base64url')}.${mac}`;
  assert.equal((await card(forged)).status, 404, "another plan's id with this MAC");
  assert.equal((await card(`c1.${p}.${'A'.repeat(22)}`)).status, 404);
  assert.equal((await card('c1.' + 'x'.repeat(300))).status, 404, 'oversized');
  assert.equal((await card('')).status, 404);
});

test('"Uusi jakolinkki" revokes the old link; the revoke survives an invite reschedule', async () => {
  const r = await call('POST', `/api/plans/${id}/card-link`, { token: EPPU, body: { rotate: true } });
  assert.equal(r.data.rotated, true);
  const fresh = tokenOf(r.data.url);
  assert.notEqual(fresh, tok);
  assert.equal((await card(tok)).status, 404, 'old link stops working');
  assert.equal((await card(fresh)).status, 200);

  // invite: reschedule rewrites the plan JSON; the share version must survive it
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Leffaan?', body: { type: 'invite', note: '', answerBy: '', autoConfirm: true, place: 'Kino', questions: [
    { id: 'q1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', start: '18:00' }], replies: [{ id: 'r1', label: 'Joo', tag: 'yes' }, { id: 'r2', label: 'Ei', tag: 'no' }] }] } } });
  const inv = c.data.plan.id;
  await call('POST', `/api/plans/${inv}/publish`, { token: EPPU, body: {} });
  await call('POST', `/api/plans/${inv}/send`, { token: SAM, body: { answers: { q1: { reply: 'r1' } } } });
  const v1 = tokenOf((await call('POST', `/api/plans/${inv}/card-link`, { token: EPPU, body: {} })).data.url);
  const v2 = tokenOf((await call('POST', `/api/plans/${inv}/card-link`, { token: EPPU, body: { rotate: true } })).data.url);
  await call('POST', `/api/plans/${inv}/confirm`, { token: EPPU, body: { timeId: 's1', slot: { date: '2026-12-11', start: '19:00', place: 'Maxim' } } });
  assert.equal((await card(v1)).status, 404, 'revoked link stays revoked after the reschedule');
  const after = await card(v2);
  assert.equal(after.status, 200);
  assert.deepEqual([after.data.card.date, after.data.card.place, after.data.card.seq], ['2026-12-11', 'Maxim', 2], 'card follows the new time');
  assert.ok(!('activity' in after.data.card), 'no activity → no activity field');
});

test('cancelled plan: neutral card without place or link', async () => {
  const fresh = tokenOf((await call('POST', `/api/plans/${id}/card-link`, { token: EPPU, body: {} })).data.url);
  await call('POST', `/api/plans/${id}/cancel`, { token: EPPU, body: {} });
  const r = await card(fresh);
  assert.equal(r.status, 200);
  assert.equal(r.data.card.state, 'cancelled');
  assert.ok(!('place' in r.data.card) && !('link' in r.data.card) && !('activity' in r.data.card));
  assert.ok(Object.keys(r.data.card).every((k) => CARD_KEYS.includes(k)));
});

test('per-IP rate limit on the public card endpoint', async () => {
  const statuses = [];
  for (let i = 0; i < 25; i++) statuses.push((await card('c1.bad.token')).status);
  assert.ok(statuses.includes(429), 'limited after ~20 requests a minute');
});
