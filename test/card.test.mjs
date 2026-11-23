// Public read-only card links (#c=…, GET /api/card) against a running `wrangler dev`.
// The card token has no member identity: it must not read answers, other plans or act as anyone,
// and it must stop working after "Uusi jakolinkki" (revoke). Their per-IP limits are tested in
// zz-ratelimit.test.mjs (last), so they don't use up the limit for the files after this one.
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

// Own test IP (TEST-NET-2): this file's deliberate failed logins mustn't use up the per-IP limit
// the other test files run under. (In production Cloudflare sets this header; clients can't.)
const IP = { 'cf-connecting-ip': '198.51.100.7' };
async function call(method, path, { token, body, headers = {} } = {}) {
  const h = { ...IP, ...headers };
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
const CARD_KEYS = ['activity', 'date', 'end', 'icsUrl', 'id', 'lang', 'link', 'place', 'seq', 'start', 'state', 'title', 'tz'];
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
  const { icsUrl, ...rest } = r.data.card;
  assert.deepEqual(rest, { id, lang: 'fi', title: 'Saunailta', state: 'confirmed', date: '2026-12-05', start: '18:00', end: '21:00', seq: 1, tz: 'Europe/Helsinki', place: 'Allas Sea Pool', link: 'https://example.com/allas', activity: 'Sauna' });
  assert.match(icsUrl, /\/ics\/i1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}\.ics$/, 'public calendar file URL');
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
  assert.ok(!('place' in r.data.card) && !('link' in r.data.card) && !('activity' in r.data.card) && !('icsUrl' in r.data.card));
  assert.ok(Object.keys(r.data.card).every((k) => CARD_KEYS.includes(k)));
});


// ---------------- calendar files: GET /ics/<token>.ics ----------------
const pathOf = (u) => new URL(u).pathname;
const ics = async (p, init = {}) => { const r = await fetch(BASE + p, { ...init, headers: { ...IP, ...(init.headers || {}) } }); return { status: r.status, headers: r.headers, text: await r.text() }; };

test('calendar files: inline text/calendar; member copies with notes, public copy without notes or names', async () => {
  const pid = await lockedPlan();
  const mine = (await call('GET', `/api/plans/${pid}`, { token: EPPU })).data.icsUrl;
  const hers = (await call('GET', `/api/plans/${pid}`, { token: SAM })).data.icsUrl;
  assert.match(mine, /\/ics\/i1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22}\.ics$/);
  assert.notEqual(mine, hers);
  const m = await ics(pathOf(mine));
  assert.equal(m.status, 200);
  assert.equal(m.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.equal(m.headers.get('content-disposition'), 'inline; filename="saunailta.ics"');
  assert.equal(m.headers.get('cache-control'), 'no-store');
  assert.match(m.headers.get('x-robots-tag') || '', /noindex/);
  assert.ok(m.text.startsWith('BEGIN:VCALENDAR') && m.text.includes(`UID:${pid}@dates`) && m.text.includes('BEGIN:VALARM'));
  assert.ok(m.text.includes('Pyyhkeet mukaan') && m.text.includes('Seurana Sam'), 'my copy: note + with whom');
  const h = await ics(pathOf(hers));
  assert.ok(h.text.includes('Pyyhkeet mukaan') && h.text.includes('Seurana Eppu'), 'her copy: note + with whom');

  const cardUrl = (await call('POST', `/api/plans/${pid}/card-link`, { token: EPPU, body: {} })).data.url;
  const pub = (await card(tokenOf(cardUrl))).data.card.icsUrl;
  const p = await ics(pathOf(pub));
  assert.equal(p.status, 200);
  assert.equal(p.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.ok(p.text.includes('SUMMARY:Saunailta') && p.text.includes('LOCATION:Allas Sea Pool') && p.text.includes('Tekeminen: Sauna'));
  for (const x of [...SECRETS, 'Seurana']) assert.ok(!p.text.includes(x), `public .ics must not contain "${x}"`);
  assert.equal((await ics(pathOf(pub), { method: 'POST' })).status, 405);

  // scope: a calendar token reads one file and nothing else; other tokens don't open files
  const it = pathOf(pub).slice('/ics/'.length, -'.ics'.length);
  for (const path of ['/api/me', '/api/plans', `/api/plans/${pid}`]) assert.equal((await call('GET', path, { token: it })).status, 401);
  assert.equal((await card(it)).status, 404, 'calendar token is not a card token');
  assert.equal((await ics(`/ics/${tokenOf(cardUrl)}.ics`)).status, 404, 'card token is not a calendar token');
  assert.equal((await ics(`/ics/${EPPU}.ics`)).status, 404, 'member token is not a calendar token');
  const other = await lockedPlan();
  const forged = `i1.${Buffer.from(`${other}:1:c`).toString('base64url')}.${it.split('.')[2]}`;
  assert.equal((await ics(`/ics/${forged}.ics`)).status, 404, "another plan's id with this MAC");
  assert.equal((await ics('/ics/nope.ics')).status, 404);

  // "Uusi jakolinkki" revokes only the public card link and its public .ics
  await call('POST', `/api/plans/${pid}/card-link`, { token: EPPU, body: { rotate: true } });
  assert.equal((await ics(pathOf(pub))).status, 404, 'public .ics revoked with the card link');
  assert.equal((await ics(pathOf(mine))).status, 200, 'my .ics still works');
  assert.equal((await ics(pathOf(hers))).status, 200, "her .ics still works");
  assert.equal((await call('GET', `/api/plans/${pid}`, { token: EPPU })).data.icsUrl, mine, 'my link is unchanged');
  const pub2 = (await card(tokenOf((await call('POST', `/api/plans/${pid}/card-link`, { token: EPPU, body: {} })).data.url))).data.card.icsUrl;
  assert.notEqual(pub2, pub);
  assert.equal((await ics(pathOf(pub2))).status, 200, 'the new public .ics works');
  const fresh = mine;

  // cancelled: the same URL now gives a CANCEL file; the plan view has no calendar link
  await call('POST', `/api/plans/${pid}/cancel`, { token: EPPU, body: {} });
  const cx = await ics(pathOf(fresh));
  assert.ok(cx.text.includes('METHOD:CANCEL') && cx.text.includes('STATUS:CANCELLED'));
  assert.equal((await call('GET', `/api/plans/${pid}`, { token: EPPU })).data.icsUrl, undefined);
});


test('"Uusi linkki" for a member revokes that member\'s calendar links only', async () => {
  const pid = await lockedPlan();
  const mine = (await call('GET', `/api/plans/${pid}`, { token: EPPU })).data.icsUrl;
  const hers = (await call('GET', `/api/plans/${pid}`, { token: SAM })).data.icsUrl;
  const pub = (await card(tokenOf((await call('POST', `/api/plans/${pid}/card-link`, { token: EPPU, body: {} })).data.url))).data.card.icsUrl;
  // what POST /api/members/<id>/link { rotate: true } does (db.bumpTokenVer); this test pair has no admin
  d1(`UPDATE members SET token_ver = token_ver + 1 WHERE id = 'cardTestSam'`);
  try {
    assert.equal((await ics(pathOf(hers))).status, 404, "her old calendar link stops working");
    assert.equal((await ics(pathOf(mine))).status, 200, 'mine is unaffected');
    assert.equal((await ics(pathOf(pub))).status, 200, 'the public one is unaffected');
    const sam2 = await signToken(SECRET, { memberId: 'cardTestSam', ver: 2 });
    const hers2 = (await call('GET', `/api/plans/${pid}`, { token: sam2 })).data.icsUrl;
    assert.notEqual(hers2, hers);
    const r = await ics(pathOf(hers2));
    assert.equal(r.status, 200, 'her new link works');
    assert.ok(r.text.includes('Seurana Eppu') && r.text.includes('Pyyhkeet mukaan'));
  } finally {
    d1(`UPDATE members SET token_ver = 1 WHERE id = 'cardTestSam'`);
  }
});

test('calendar landing page /cal is a static page (token only in the fragment)', async () => {
  const r = await fetch(BASE + '/cal');
  assert.equal(r.status, 200);
  const html = await r.text();
  assert.ok(html.includes('/js/cal.js') && html.includes('noindex'));
  const js = await (await fetch(BASE + '/js/cal.js')).text();
  assert.ok(js.includes('location.hash') && js.includes('/ics/'), 'reads the token from the fragment and opens /ics/…');
});
