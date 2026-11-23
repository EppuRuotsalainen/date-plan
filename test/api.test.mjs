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
import { fetchMember } from './fetch-member.mjs';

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
// Every run adds plans to the local test pair; keep it well under the 300-plans-per-pair cap
// (local test database only): above 200, drop all but the newest 100.
d1(`DELETE FROM plans WHERE pair_id IN (SELECT pair_id FROM plans GROUP BY pair_id HAVING COUNT(*) > 200)
      AND id NOT IN (SELECT id FROM plans p2 WHERE p2.pair_id = plans.pair_id ORDER BY created_at DESC LIMIT 100);
    DELETE FROM responses WHERE plan_id NOT IN (SELECT id FROM plans);
    DELETE FROM tg_messages WHERE plan_id NOT IN (SELECT id FROM plans);`);
const members = d1('SELECT id, name, token_ver, can_propose FROM members ORDER BY is_admin DESC, created_at');
const [eppu, sam] = members;
d1(`UPDATE members SET tg_user_id = NULL, tg_chat_id = NULL, tg_dm = 0`); // Telegram tests may have linked them
const tokens = {
  eppu: await signToken(SECRET, { memberId: eppu.id, ver: eppu.token_ver }),
  sam: await signToken(SECRET, { memberId: sam.id, ver: sam.token_ver }),
};

async function call(method, path, { token, body, headers = {}, raw } = {}) {
  const h = { ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined && !raw) h['content-type'] = 'application/json';
  const res = await fetchMember(BASE + path, { method, headers: h, body: raw ?? (body === undefined ? undefined : JSON.stringify(body)) });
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

test('rejects missing, malformed, forged and tampered tokens', async () => {
  assert.equal((await call('GET', '/api/me')).status, 401);
  assert.equal((await call('GET', '/api/me', { token: 'garbage' })).status, 401);
  const forged = await signToken('x'.repeat(40), { memberId: eppu.id, ver: eppu.token_ver });
  assert.equal((await call('GET', '/api/me', { token: forged })).status, 401);
  const t = tokens.eppu;
  const tampered = t.slice(0, -2) + (t.endsWith('AA') ? 'BB' : 'AA');
  assert.equal((await call('GET', '/api/me', { token: tampered })).status, 401);
  const oldVer = await signToken(SECRET, { memberId: eppu.id, ver: eppu.token_ver + 99 });
  assert.equal((await call('GET', '/api/me', { token: oldVer })).status, 401);
  assert.equal((await call('GET', '/api/me', { token: tokens.eppu })).status, 200);
});

test('token in query string is not accepted', async () => {
  assert.equal((await call('GET', '/api/me?k=' + tokens.eppu)).status, 401);
});

test('API responses carry security headers', async () => {
  const r = await call('GET', '/api/me', { token: tokens.eppu });
  assert.equal(r.headers.get('referrer-policy'), 'no-referrer');
  assert.equal(r.headers.get('cache-control'), 'no-store');
  assert.match(r.headers.get('x-robots-tag'), /noindex/);
});

test('static page has noindex + referrer policy + robots.txt', async () => {
  const html = await (await fetch(BASE + '/')).text();
  assert.match(html, /name="robots" content="noindex/);
  assert.match(html, /name="referrer" content="no-referrer"/);
  assert.match(await (await fetch(BASE + '/robots.txt')).text(), /Disallow: \//);
});

test('only members allowed to propose can create plans', async () => {
  assert.equal((await call('POST', '/api/plans', { token: tokens.sam, body: plan() })).status, 403);
});

test('oversized bodies are rejected (413), before parsing', async () => {
  const big = JSON.stringify(plan({ title: 'x' })).replace('"note":""', `"note":"${'x'.repeat(20000)}"`);
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, raw: big, headers: { 'content-type': 'application/json' } })).status, 413);
  // chunked body without content-length
  const stream = new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode(big)); c.close(); } });
  const r = await fetch(BASE + '/api/plans', { method: 'POST', duplex: 'half', body: stream, headers: { authorization: 'Bearer ' + tokens.eppu, 'content-type': 'application/json' } });
  assert.equal(r.status, 413);
});

test('hard caps and validation', async () => {
  const tooMany = plan();
  tooMany.body.questions = Array.from({ length: 11 }, (_, i) => ({ id: 'q' + i, kind: 'choice', options: [] }));
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: tooMany })).status, 400);
  const tooManyOpts = plan();
  tooManyOpts.body.questions[1].options = Array.from({ length: 13 }, (_, i) => ({ id: 'x' + i, label: 'o' + i }));
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: tooManyOpts })).status, 400);
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: plan({ title: 'x'.repeat(81) }) })).status, 400);
  const httpLink = plan();
  httpLink.body.questions[1].options[0].link = 'http://example.com';
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: httpLink })).status, 400);
  const jsLink = plan();
  jsLink.body.questions[1].options[0].link = 'javascript:alert(1)';
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: jsLink })).status, 400);
  const badTime = plan();
  badTime.body.questions[0].options[0].start = '25:00';
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, body: badTime })).status, 400);
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, raw: 'nope', headers: { 'content-type': 'text/plain' } })).status, 415);
  assert.equal((await call('POST', '/api/plans', { token: tokens.eppu, raw: '{bad', headers: { 'content-type': 'application/json' } })).status, 400);
});

test('drafts are private; plan-scoped links only open their plan', async () => {
  const c = await call('POST', '/api/plans', { token: tokens.eppu, body: plan() });
  assert.equal((await call('GET', `/api/plans/${c.data.plan.id}`, { token: tokens.sam })).status, 404);
  const a = await published();
  const b = await published();
  assert.equal((await call('GET', `/api/plans/${a.id}`, { token: a.shareToken })).status, 200);
  assert.equal((await call('GET', `/api/plans/${b.id}`, { token: a.shareToken })).status, 404);
  const list = await call('GET', '/api/plans', { token: a.shareToken });
  assert.deepEqual(list.data.plans.map((p) => p.id), [a.id]);
  // the scoped token cannot mint links or create plans
  assert.equal((await call('POST', `/api/members/${sam.id}/link`, { token: a.shareToken, body: {} })).status, 403);
});

test('answerer cannot edit, publish, confirm or delete', async () => {
  const { id } = await published();
  for (const [m, p] of [['PUT', ''], ['POST', '/publish'], ['POST', '/confirm'], ['POST', '/cancel'], ['DELETE', '']]) {
    const r = await call(m, `/api/plans/${id}${p}`, { token: tokens.sam, body: m === 'DELETE' ? undefined : plan() });
    assert.equal(r.status, 403, `${m} ${p}`);
  }
});

test('answers: validation, statuses, send, edit after send, lock-in rules', async () => {
  const { id } = await published();
  const save = (answers) => call('PUT', `/api/plans/${id}/response`, { token: tokens.sam, body: { answers } });
  assert.equal((await save({ t1: { slots: { s1: 'perhaps' } } })).status, 400);
  assert.equal((await save({ a1: { sel: ['o1', 'o2'] } })).status, 400); // single select
  assert.equal((await save({ a1: { other: 'x'.repeat(301) } })).status, 400);
  let r = await save({ t1: { slots: { s1: 'yes', zz: 'no' } }, nope: {} });
  assert.equal(r.data.status, 'in_progress');
  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: tokens.eppu, body: { timeId: 's1' } })).status, 409);
  r = await call('POST', `/api/plans/${id}/send`, { token: tokens.sam, body: { answers: { t1: { slots: { s1: 'yes', s2: 'maybe' } }, a1: { other: 'Pizza' } } } });
  assert.equal(r.data.status, 'final');
  assert.equal((await save({ t1: { slots: { s1: 'yes', s2: 'no' } } })).data.status, 'updated');
  const g = await call('GET', `/api/plans/${id}`, { token: tokens.eppu });
  assert.equal(g.data.status, 'updated');
  assert.deepEqual(g.data.responses[0].answers, { t1: { slots: { s1: 'yes', s2: 'no' } } });
  // lock in with her own idea
  await save({ t1: { slots: { s1: 'yes' } }, a1: { other: 'Pizza' } });
  const c = await call('POST', `/api/plans/${id}/confirm`, { token: tokens.eppu, body: { timeId: 's1', activityOther: true, note: 'Varaan' } });
  assert.equal(c.status, 200);
  assert.equal(c.data.plan.confirmed.activity, 'Pizza');
  assert.equal((await save({})).status, 409); // locked after confirm
  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: tokens.eppu, body: { timeId: 'nope' } })).status, 400);
});

test('optimistic concurrency on plan edits', async () => {
  const c = await call('POST', '/api/plans', { token: tokens.eppu, body: plan() });
  const id = c.data.plan.id;
  assert.equal((await call('PUT', `/api/plans/${id}`, { token: tokens.eppu, body: { ...plan(), rev: 1 } })).status, 200);
  assert.equal((await call('PUT', `/api/plans/${id}`, { token: tokens.eppu, body: { ...plan(), rev: 1 } })).status, 409);
});

test('daily cron reminds about overdue unanswered plans once', async () => {
  await fetch(MOCK + '/__reset', { method: 'POST' });
  const c = await call('POST', '/api/plans', { token: tokens.eppu, body: plan({ title: 'Myöhässä' }) });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: tokens.eppu, body: {} });
  d1(`UPDATE plans SET answer_by = '2020-01-01' WHERE id = '${id}'`);
  await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('0 5 * * *'));
  await new Promise((r) => setTimeout(r, 700));
  await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('0 5 * * *'));
  await new Promise((r) => setTimeout(r, 700));
  const calls = await (await fetch(MOCK + '/__calls')).json();
  const reminders = calls.filter((x) => x.method === 'sendMessage' && x.body.text.includes('Myöhässä'));
  assert.equal(reminders.length, 1);
});

test('admin can rotate a member link; old link stops working', async () => {
  const r = await call('POST', `/api/members/${sam.id}/link`, { token: tokens.eppu, body: { rotate: true } });
  assert.equal(r.status, 200);
  assert.equal((await call('GET', '/api/me', { token: tokens.sam })).status, 401);
  const fresh = new URLSearchParams(r.data.url.split('#')[1]).get('k');
  assert.equal((await call('GET', '/api/me', { token: fresh })).status, 200);
  assert.equal((await call('POST', `/api/members/${eppu.id}/link`, { token: fresh, body: {} })).status, 403);
  d1(`UPDATE members SET token_ver = ${sam.token_ver} WHERE id = '${sam.id}'`); // restore for other runs
});

test('telegram webhook requires the secret header', async () => {
  const update = { update_id: 1, message: { message_id: 1, chat: { id: 5, type: 'private' }, from: { id: 5 }, text: '/stop' } };
  assert.equal((await call('POST', '/tg/webhook', { body: update })).status, 401);
  assert.equal((await call('POST', '/tg/webhook', { body: update, headers: { 'x-telegram-bot-api-secret-token': 'wrong-secret-value-xx' } })).status, 401);
  assert.equal((await call('POST', '/tg/webhook', { body: update, headers: { 'x-telegram-bot-api-secret-token': vars.TG_WEBHOOK_SECRET } })).status, 200);
});


test('drafts: ready flag, cleaned on send, empty drafts refused, past-date details', async () => {
  const draft = plan({ title: '' });
  draft.body.questions[0].options.push({ id: 's9', date: '', start: '' });
  draft.body.questions[1].options.push({ id: 'o9', label: '' });
  const c = await call('POST', '/api/plans', { token: tokens.eppu, body: draft });
  const id = c.data.plan.id;
  assert.equal((await call('POST', `/api/plans/${id}/ready`, { token: tokens.sam, body: { ready: true } })).status, 404);
  assert.deepEqual((await call('POST', `/api/plans/${id}/ready`, { token: tokens.eppu, body: { ready: true } })).data, { ready: true });
  let item = (await call('GET', '/api/plans', { token: tokens.eppu })).data.plans.find((p) => p.id === id);
  assert.equal(item.status, 'ready');
  assert.equal(item.issues, null);

  const pub = await call('POST', `/api/plans/${id}/publish`, { token: tokens.eppu, body: {} });
  assert.equal(pub.status, 200);
  assert.equal(pub.data.delivered, false, 'Sam has no Telegram linked');
  assert.equal(pub.data.plan.ready, false);
  assert.equal(pub.data.plan.title, 'Nähdäänkö tällä viikolla?', 'empty title gets the default');
  assert.deepEqual(pub.data.plan.body.questions[0].options.map((o) => o.id), ['s1', 's2']);
  assert.deepEqual(pub.data.plan.body.questions[1].options.map((o) => o.id), ['o1', 'o2']);
  assert.equal((await call('POST', `/api/plans/${id}/ready`, { token: tokens.eppu, body: { ready: false } })).status, 409);

  const empty = plan();
  empty.body.questions = [{ id: 'q', kind: 'choice', options: [{ id: 'x', label: '' }] }];
  const e = await call('POST', '/api/plans', { token: tokens.eppu, body: empty });
  const r = await call('POST', `/api/plans/${e.data.plan.id}/publish`, { token: tokens.eppu, body: {} });
  assert.equal(r.status, 400);
  assert.equal(r.data.field, 'questions');
  assert.equal((await call('GET', `/api/plans/${e.data.plan.id}`, { token: tokens.eppu })).data.plan.state, 'draft');

  const past = plan();
  past.body.answerBy = '2020-01-01';
  past.body.questions[0].options[0].date = '2020-01-03';
  const pc = await call('POST', '/api/plans', { token: tokens.eppu, body: past });
  item = (await call('GET', '/api/plans', { token: tokens.eppu })).data.plans.find((p) => p.id === pc.data.plan.id);
  assert.equal(item.issues.answerBy, '2020-01-01');
  assert.deepEqual(item.issues.pastSlots, [{ date: '2020-01-03', start: '18:00' }]);
});
