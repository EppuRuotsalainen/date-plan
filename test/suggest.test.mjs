// Her own suggestions (times on the time question, options on a choice question), stored in her
// answers: validation and caps, and locking one in exactly like one of my own.
// Against a running `wrangler dev`. Own pair, like card.test.mjs, so the real pair's per-member
// rate limit and plan cap stay untouched.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';
import { todayIn, addDays, zonedToUtc } from '../public/js/shared/fmt.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairSugTest', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('sugTestEppu', 'pairSugTest', 'Eppu', 1, 0, 9200000000000), ('sugTestSam', 'pairSugTest', 'Sam', 0, 0, 9200000000001);
    DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairSugTest');
    DELETE FROM plans WHERE pair_id = 'pairSugTest';`);
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'sugTestEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'sugTestSam', ver: 1 });

async function call(method, path, { token, body } = {}) {
  const h = { 'cf-connecting-ip': '198.51.100.9' };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const today = todayIn('Europe/Helsinki');
const day = (n) => addDays(today, n);

async function publish(body, title = 'Ehdotustesti') {
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title, body } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const p = await call('POST', `/api/plans/${c.data.plan.id}/publish`, { token: EPPU, body: {} });
  assert.equal(p.status, 200, JSON.stringify(p.data));
  return c.data.plan.id;
}
const poll = () => ({ note: '', answerBy: '', place: 'Kotona', questions: [
  { id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', date: day(3), start: '18:00' }, { id: 's2', date: day(4), start: '12:00' }] },
  { id: 'a1', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Sauna' }] },
  { id: 'c1', kind: 'choice', allowOther: false, options: [{ id: 'f1', label: 'Pizza' }] },
] });
const save = (id, answers) => call('PUT', `/api/plans/${id}/response`, { token: SAM, body: { answers } });
const send = (id, answers) => call('POST', `/api/plans/${id}/send`, { token: SAM, body: { answers } });

test('suggestions: shape, caps of 3, unique ids, https links; only where another answer is allowed', async () => {
  const id = await publish(poll());
  const sug = (n, start = '18:00') => Array.from({ length: n }, (_, i) => ({ id: 'hs' + i, date: day(5 + i), start }));
  let r = await save(id, { t1: { sug: sug(3), other: 'käy myös myöhemmin' }, a1: { own: [{ id: 'ho1', label: 'Keilailu', place: 'Tapiola', link: 'https://keilailu.fi/x', note: '**kiva**' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.answers.t1.sug.map((o) => o.id), ['hs0', 'hs1', 'hs2']);
  assert.equal(r.data.answers.t1.other, 'käy myös myöhemmin', 'the note');
  assert.deepEqual(r.data.answers.a1.own[0], { id: 'ho1', label: 'Keilailu', place: 'Tapiola', link: 'https://keilailu.fi/x', note: '**kiva**' });

  for (const [what, answers] of [
    ['4 times', { t1: { sug: sug(4) } }],
    ['4 options', { a1: { own: [1, 2, 3, 4].map((i) => ({ id: 'own' + i, label: 'x' + i })) } }],
    ['bad date', { t1: { sug: [{ id: 'hx', date: '2026-02-30', start: '18:00' }] } }],
    ['bad time', { t1: { sug: [{ id: 'hx', date: day(5), start: '25:00' }] } }],
    ['no start', { t1: { sug: [{ id: 'hx', date: day(5) }] } }],
    ['duplicate id', { t1: { sug: [{ id: 'hx', date: day(5), start: '18:00' }, { id: 'hx', date: day(6), start: '18:00' }] } }],
    ["my option's id", { t1: { sug: [{ id: 's1', date: day(5), start: '18:00' }] } }],
    ['id across questions', { t1: { sug: [{ id: 'hx', date: day(5), start: '18:00' }] }, a1: { own: [{ id: 'hx', label: 'x' }] } }],
    ['bad id', { t1: { sug: [{ id: 'a b', date: day(5), start: '18:00' }] } }],
    ['empty label', { a1: { own: [{ id: 'hx', label: '  ' }] } }],
    ['http link', { a1: { own: [{ id: 'hx', label: 'x', link: 'http://x.fi' }] } }],
    ['long label', { a1: { own: [{ id: 'hx', label: 'x'.repeat(81) }] } }],
    ['past time', { t1: { sug: [{ id: 'hx', date: day(-1), start: '18:00' }] } }],
  ]) {
    r = await save(id, answers);
    assert.equal(r.status, 400, `${what}: ${JSON.stringify(r.data)}`);
  }
  // a question that doesn't allow another answer: suggestions are dropped (like the free text)
  r = await save(id, { c1: { sel: ['f1'], own: [{ id: 'hz', label: 'Sushi' }] } });
  assert.deepEqual(r.data.answers.c1, { sel: ['f1'] });
});

test('a stored suggestion whose time has passed is kept; changing it to the past is refused; old free text stays', async () => {
  const id = await publish(poll());
  let r = await save(id, { t1: { sug: [{ id: 'hp', date: day(5), start: '18:00' }] }, a1: { other: 'Keilailu tai biljardi' } });
  assert.equal(r.status, 200);
  // the time passes (simulated): her suggestion is now yesterday
  const stored = JSON.parse(d1(`SELECT answers FROM responses WHERE plan_id = '${id}' AND member_id = 'sugTestSam'`)[0].answers);
  stored.t1.sug[0].date = day(-1);
  d1(`UPDATE responses SET answers = '${JSON.stringify(stored)}' WHERE plan_id = '${id}' AND member_id = 'sugTestSam'`);
  r = await save(id, stored);
  assert.equal(r.status, 200, 'unchanged past suggestion is accepted');
  assert.equal(r.data.answers.t1.sug[0].date, day(-1));
  assert.equal(r.data.answers.a1.other, 'Keilailu tai biljardi', 'older free text on a choice question is kept');
  r = await save(id, { t1: { sug: [{ id: 'hp', date: day(-2), start: '18:00' }] } });
  assert.equal(r.status, 400, 'moving it further into the past is refused');
});

test('locking in her suggested time and her own activity works like mine (snapshot, .ics, reschedule)', async () => {
  const id = await publish(poll(), 'Lauantai?');
  const answers = {
    t1: { slots: { s1: 'no', s2: 'no' }, sug: [{ id: 'hs1', date: day(6), start: '19:00', end: '21:00' }] },
    a1: { own: [{ id: 'ho1', label: 'Keilailu', place: 'Tapiola', link: 'https://keilailu.fi/x' }] },
  };
  assert.equal((await send(id, answers)).status, 200);

  const g = await call('GET', `/api/plans/${id}`, { token: EPPU });
  assert.deepEqual(g.data.responses[0].answers.t1.sug, answers.t1.sug, 'my view gets her suggestions');

  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'nope' } })).status, 400, 'unknown time');
  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'hs1', activityId: 'nope' } })).status, 400, 'unknown activity');
  const c = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'hs1', activityId: 'ho1' } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  const conf = c.data.plan.confirmed;
  assert.deepEqual([conf.timeId, conf.date, conf.start, conf.end], ['hs1', day(6), '19:00', '21:00']);
  assert.deepEqual([conf.activity, conf.place, conf.link], ['Keilailu', 'Tapiola', 'https://keilailu.fi/x'], "her activity's place and link");
  const ics = await fetch(c.data.icsUrl).then((r) => r.text());
  const utc = new Date(zonedToUtc(day(6), '19:00', 'Europe/Helsinki')).toISOString().replace(/[-:]|\.\d{3}/g, '');
  assert.ok(ics.includes(`DTSTART:${utc}`), `her time in the calendar file (${utc})`);
  assert.match(ics, /DESCRIPTION:Tekeminen: Keilailu/);
  assert.match(ics, /LOCATION:Tapiola/);

  // reschedule: her other times and mine are offered again; my time works too
  const r2 = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's2' } });
  assert.equal(r2.status, 200);
  assert.equal(r2.data.plan.confirmed.place, 'Kotona', "my time: the plan's shared place");
  assert.equal(r2.data.plan.confirmSeq, c.data.plan.confirmSeq + 1, "a new SEQUENCE");
});

test('invite: "no" + her suggested time → lock in her time; a later reschedule still edits my one time', async () => {
  const invite = { type: 'invite', autoConfirm: true, note: '', answerBy: '', place: 'Bio Rex', questions: [
    { id: 'q1', kind: 'time', allowOther: true, options: [{ id: 'mine1', date: day(2), start: '18:00' }],
      replies: [{ id: 'ry', label: 'Joo', tag: 'yes' }, { id: 'rn', label: 'Ei käy', tag: 'no' }] }] };
  const id = await publish(invite, 'Leffaan?');
  const r = await send(id, { q1: { reply: 'rn', sug: [{ id: 'hsx', date: day(3), start: '20:00' }] } });
  assert.equal(r.status, 200);
  assert.equal(r.data.confirmed, false, 'a no never confirms');
  const c = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'hsx' } });
  assert.equal(c.status, 200, JSON.stringify(c.data));
  assert.deepEqual([c.data.plan.confirmed.date, c.data.plan.confirmed.start, c.data.plan.confirmed.place], [day(3), '20:00', 'Bio Rex']);
  assert.equal(c.data.plan.confirmed.reply, 'Ei käy');
  // reschedule an invite = edit its one time: the plan's own time keeps its id
  const m = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'mine1', slot: { date: day(4), start: '19:00', place: 'Tennispalatsi' } } });
  assert.equal(m.status, 200, JSON.stringify(m.data));
  assert.deepEqual(m.data.plan.body.questions[0].options.map((o) => [o.id, o.date, o.start]), [['mine1', day(4), '19:00']]);
});

// ---------- B: when she says no — close ("Ei käynyt") and expiry ("Vanhentunut") ----------

test('close: only my open plan; "Ei käynyt" in the list; she can no longer answer; no lock-in after', async () => {
  const id = await publish(poll(), 'Ei käy?');
  assert.equal((await send(id, { t1: { slots: { s1: 'no', s2: 'no' } } })).status, 200);
  assert.equal((await call('POST', `/api/plans/${id}/close`, { token: SAM, body: {} })).status, 403, 'only the creator');
  const c = await call('POST', `/api/plans/${id}/close`, { token: EPPU, body: {} });
  assert.equal(c.status, 200);
  assert.equal(c.data.plan.state, 'closed');
  assert.equal((await call('POST', `/api/plans/${id}/close`, { token: EPPU, body: {} })).status, 409, 'only an open plan');
  const mine = (await call('GET', '/api/plans', { token: EPPU })).data.plans.find((p) => p.id === id);
  const hers = (await call('GET', '/api/plans', { token: SAM })).data.plans.find((p) => p.id === id);
  assert.deepEqual([mine.state, mine.status, hers.status], ['closed', 'closed', 'closed']);
  assert.equal((await save(id, { t1: { slots: { s1: 'yes' } } })).status, 409, 'she can no longer answer');
  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1' } })).status, 409, 'no lock-in');
  assert.equal((await call('PUT', `/api/plans/${id}`, { token: EPPU, body: { lang: 'fi', title: 'x', body: poll(), rev: 2 } })).status, 409, 'no edits');

  const draft = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Luonnos', body: poll() } });
  assert.equal((await call('POST', `/api/plans/${draft.data.plan.id}/close`, { token: EPPU, body: {} })).status, 409, 'not a draft');
});

test('daily cron: expires open plans whose times (mine and hers) have all started; nothing else', async () => {
  const pastPoll = () => ({ note: '', answerBy: '', questions: [
    { id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', date: day(-2), start: '18:00' }] }] });
  const allPast = await publish(pastPoll(), 'Kaikki ohi');
  const herAhead = await publish(pastPoll(), 'Ehdotus edessä');
  const herPast = await publish(pastPoll(), 'Ehdotuskin ohi');
  const ahead = await publish(poll(), 'Tulossa');
  const noTimes = await publish({ note: '', answerBy: '', questions: [{ id: 'c1', kind: 'choice', options: [{ id: 'f1', label: 'Pizza' }] }] }, 'Ei aikoja');
  const draft = (await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Luonnos', body: pastPoll() } })).data.plan.id;
  const locked = await publish(pastPoll(), 'Sovittu jo');
  await send(locked, { t1: { slots: { s1: 'yes' } } });
  await call('POST', `/api/plans/${locked}/confirm`, { token: EPPU, body: { timeId: 's1' } });
  // her suggestions (stored directly: the API refuses new times in the past)
  const setSug = (id, date) => d1(`INSERT OR REPLACE INTO responses (plan_id, member_id, answers, status, updated_at)
    VALUES ('${id}', 'sugTestSam', '${JSON.stringify({ t1: { slots: { s1: 'no' }, sug: [{ id: 'hx1', date, start: '18:00' }] } })}', 'final', 0)`);
  setSug(herAhead, day(2));
  setSug(herPast, day(-1));

  await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('0 5 * * *'));
  const state = async (id) => (await call('GET', `/api/plans/${id}`, { token: EPPU })).data.plan.state;
  assert.deepEqual(
    [await state(allPast), await state(herPast), await state(herAhead), await state(ahead), await state(noTimes), await state(draft), await state(locked)],
    ['expired', 'expired', 'open', 'open', 'open', 'draft', 'confirmed']);
  const row = (await call('GET', '/api/plans', { token: SAM })).data.plans.find((p) => p.id === allPast);
  assert.equal(row.status, 'expired', 'her list: "Vanhentunut"');
  assert.equal((await save(allPast, { t1: { slots: { s1: 'yes' } } })).status, 409);
});

test('"Ei käy" (nofit): my status for a poll with every time "no" and nothing of hers ahead; not hers, not invites', async () => {
  const id = await publish(poll(), 'Ei sovi?');
  await send(id, { t1: { slots: { s1: 'no', s2: 'no' } } });
  const mine = async () => (await call('GET', '/api/plans', { token: EPPU })).data.plans.find((p) => p.id === id).status;
  const hers = async () => (await call('GET', '/api/plans', { token: SAM })).data.plans.find((p) => p.id === id).status;
  assert.equal(await mine(), 'nofit');
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.status, 'nofit', 'plan view too');
  assert.equal(await hers(), 'final', 'her side: answered');
  await send(id, { t1: { slots: { s1: 'no', s2: 'no' }, sug: [{ id: 'hn1', date: day(9), start: '18:00' }] } });
  assert.equal(await mine(), 'final', 'her time ahead: lockable again');

  const invite = { type: 'invite', autoConfirm: false, note: '', answerBy: '', questions: [
    { id: 'q1', kind: 'time', options: [{ id: 'm1', date: day(2), start: '18:00' }], replies: [{ id: 'ry', label: 'Joo', tag: 'yes' }, { id: 'rn', label: 'Ei', tag: 'no' }] }] };
  const inv = await publish(invite, 'Kutsu');
  await send(inv, { q1: { reply: 'rn' } });
  const row = (await call('GET', '/api/plans', { token: EPPU })).data.plans.find((p) => p.id === inv);
  assert.deepEqual([row.status, row.reply.tag], ['final', 'no'], 'an invite keeps her reply as its badge');
});

test('answering counts as opening (also without ever opening the plan); older answers fall back to the answer time', async () => {
  const id = await publish(poll(), 'Avaamatta?');
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.partnerViews, null, 'not opened, not answered');
  const t0 = Date.now();
  await save(id, { t1: { slots: { s1: 'yes' } } }); // straight to the API, no GET first (like a Telegram tap)
  const v = (await call('GET', `/api/plans/${id}`, { token: EPPU })).data.partnerViews;
  assert.ok(v && v.first >= t0 - 1000, JSON.stringify(v));
  // answered before this was recorded: no view row → the answer time
  await send(id, { t1: { slots: { s1: 'yes', s2: 'no' } } });
  d1(`DELETE FROM plan_views WHERE plan_id = '${id}' AND member_id = 'sugTestSam'`);
  const sentAt = (await call('GET', `/api/plans/${id}`, { token: EPPU })).data.responses[0].sentAt;
  assert.deepEqual((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.partnerViews, { first: sentAt, last: sentAt });
});

test('end at or before the start: refused on create, draft save, her suggestions and the invite reschedule', async () => {
  const body = (start, end) => ({ note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: day(3), start, end }] }] });
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'x', body: body('18:31', '18:30') } })).status, 400);
  const d = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'x', body: body('18:00', '19:00') } });
  assert.equal((await call('PUT', `/api/plans/${d.data.plan.id}`, { token: EPPU, body: { lang: 'fi', title: 'x', body: body('19:00', '19:00'), rev: d.data.plan.rev } })).status, 400);

  const id = await publish(poll());
  assert.equal((await save(id, { t1: { sug: [{ id: 'hb1', date: day(6), start: '20:00', end: '19:59' }] } })).status, 400);

  const invite = { type: 'invite', autoConfirm: false, note: '', answerBy: '', questions: [
    { id: 'q1', kind: 'time', options: [{ id: 'm1', date: day(2), start: '17:40', end: '18:30' }], replies: [{ id: 'ry', label: 'Joo', tag: 'yes' }, { id: 'rn', label: 'Ei', tag: 'no' }] }] };
  const inv = await publish(invite, 'Siirrettävä');
  await send(inv, { q1: { reply: 'ry' } });
  assert.equal((await call('POST', `/api/plans/${inv}/confirm`, { token: EPPU, body: { timeId: 'm1' } })).status, 200);
  const r = await call('POST', `/api/plans/${inv}/confirm`, { token: EPPU, body: { timeId: 'm1', slot: { date: day(2), start: '18:31', end: '18:30' } } });
  assert.deepEqual([r.status, r.data.field], [400, 'q0.o0.end'], 'the reschedule that once saved "klo 18.31–18.30"');
});
