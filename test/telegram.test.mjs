// v1.5 Telegram flows against wrangler dev + test/mock-telegram.mjs.
//   npx wrangler dev --test-scheduled --var TG_BOT_TOKEN:123456:fake-test-token --var BOT_USERNAME:dates_test_bot
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken, hmac } from '../src/token.js';
import { todayIn, addDays } from '../public/js/shared/fmt.js';
import { fetchMember } from './fetch-member.mjs';

const BASE = process.env.BASE || 'http://localhost:8787';
const MOCK = process.env.MOCK || 'http://127.0.0.1:8789';
const BOT_TOKEN = process.env.TEST_BOT_TOKEN || '123456:fake-test-token';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
const [eppu, sam] = d1('SELECT id, name, token_ver FROM members ORDER BY is_admin DESC, created_at');
// clean slate (Finnish default); reminders off, so a run near a reminder's time never adds a message (reminders-cron.test.mjs tests them)
d1(`UPDATE members SET tg_user_id = NULL, tg_chat_id = NULL, tg_dm = 0, lang = NULL, reminders = '{"on":false,"at":[]}'`);
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: eppu.id, ver: eppu.token_ver });
// Telegram app language 'en' on purpose: member language must come from the app (default Finnish), not language_code.
const SAM_TG = { id: 7001, first_name: 'Sam', language_code: 'en' };
const EPPU_TG = { id: 7002, first_name: 'Eppu', language_code: 'fi' };

const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
async function initData(user, { authDate = Math.floor(Date.now() / 1000), token = BOT_TOKEN } = {}) {
  const p = new URLSearchParams({ auth_date: String(authDate), query_id: 'AAHtest', user: JSON.stringify(user) });
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  p.set('hash', hex(await hmac(await hmac('WebAppData', token), check)));
  return p.toString();
}
async function call(method, path, { token, init, body, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (init) h['x-tg-init-data'] = init;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetchMember(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
let updateId = 1000;
const hook = (update) => call('POST', '/tg/webhook', { body: { update_id: ++updateId, ...update }, headers: { 'x-telegram-bot-api-secret-token': vars.TG_WEBHOOK_SECRET } });
const msg = (from, text) => hook({ message: { message_id: ++updateId, date: 0, chat: { id: from.id, type: 'private' }, from, text } });
const tap = (from, data, messageId = 555) => hook({ callback_query: { id: 'cq' + (++updateId), from, data, message: { message_id: messageId, chat: { id: from.id, type: 'private' } } } });
const reset = () => fetch(MOCK + '/__reset', { method: 'POST' });
const calls = async () => { await new Promise((r) => setTimeout(r, 400)); return (await fetch(MOCK + '/__calls')).json(); };
const to = (cs, chat, method = 'sendMessage') => cs.filter((c) => c.method === method && String(c.body.chat_id ?? '') === String(chat));
const quickPlan = { lang: 'fi', title: 'Vapaa pe 18.00?', body: { note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', start: '18:00' }] }] } };
const bigPlan = { lang: 'fi', title: 'Viikonloppu', body: { note: '', answerBy: '', questions: [
  { id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-05', start: '12:00' }, { id: 's2', date: '2026-12-06', start: '14:00' }] },
  { id: 'a1', kind: 'choice', role: 'activity', options: [{ id: 'o1', label: 'Sauna' }] }] } };
async function publish(p) {
  const c = await call('POST', '/api/plans', { token: EPPU, body: p });
  assert.ok(c.status < 300, `create plan: ${c.status} ${JSON.stringify(c.data)}`);
  const pub = await call('POST', `/api/plans/${c.data.plan.id}/publish`, { token: EPPU, body: {} });
  assert.ok(pub.status < 300, `publish plan: ${pub.status} ${JSON.stringify(pub.data)}`);
  return c.data.plan.id;
}

let inviteCode;
test('opt-in: admin invite → /start <code> links her Telegram (one-time)', async () => {
  const inv = await call('POST', '/api/invites', { token: EPPU, body: { memberId: sam.id } });
  assert.equal(inv.status, 200);
  assert.match(inv.data.url, /^https:\/\/t\.me\/dates_test_bot\?start=[A-Za-z0-9]{32}$/);
  inviteCode = inv.data.url.split('start=')[1];
  assert.equal(d1(`SELECT COUNT(*) AS n FROM tg_invites WHERE code_hash = '${inviteCode}'`)[0].n, 0, 'only the hash is stored');
  const ready = await call('POST', '/api/plans', { token: EPPU, body: quickPlan });
  await call('POST', `/api/plans/${ready.data.plan.id}/ready`, { token: EPPU, body: { ready: true } });
  await reset();
  await msg(SAM_TG, '/start ' + inviteCode);
  const cs = await calls();
  const linkedNotice = to(cs, vars.TG_CHAT_ID)[0];
  assert.match(linkedNotice?.body.text || '', /<b>Sam yhdisti Telegramin<\/b>\nSinulla on \d+ valmi(s|sta) suunnitelma/);
  const welcome = to(cs, 7001)[0];
  assert.equal(welcome.body.text, 'Hei Sam! 🍺 Eppu lähettää ehdotuksensa tänne. Vastaat niihin suoraan napeilla.', 'short welcome; /stop info is in /help');
  assert.ok(welcome.body.reply_markup.inline_keyboard[0][0].web_app.url.includes('?tg=1'));
  const menu = cs.find((c) => c.method === 'setChatMenuButton' && c.body.chat_id === 7001);
  assert.equal(menu?.body.menu_button.text, 'Avaa', 'menu button labelled in her language');
  const row = d1(`SELECT tg_user_id, tg_chat_id, tg_dm FROM members WHERE id = '${sam.id}'`)[0];
  assert.deepEqual(row, { tg_user_id: 7001, tg_chat_id: 7001, tg_dm: 1 });
  // reuse + garbage
  await reset();
  await msg({ id: 9999, first_name: 'X', language_code: 'en' }, '/start ' + inviteCode);
  await msg({ id: 9999, first_name: 'X', language_code: 'en' }, '/start nope');
  // a used or malformed code from a non-member: the same neutral reply (in DEFAULT_LANG, Finnish)
  assert.ok(to(await calls(), 9999).every((c) => c.body.text === 'Tämä on yksityinen botti, joka toimii vain kutsulla.'));
  assert.equal(d1(`SELECT COUNT(*) AS n FROM members WHERE tg_user_id = 9999`)[0].n, 0);
});

test('strangers: one short neutral reply for anything, nothing revealed, nobody notified, rate limited', async () => {
  const PRIVATE = 'Tämä on yksityinen botti, joka toimii vain kutsulla.';
  const cases = [
    [{ id: 9981, first_name: 'S1' }, '/start'],
    [{ id: 9982, first_name: 'S2' }, '/start nope'],
    [{ id: 9983, first_name: 'S3' }, '/start ' + 'A'.repeat(32)],
    [{ id: 9984, first_name: 'S4' }, '/help'],
    [{ id: 9985, first_name: 'S5' }, '/stop'],
    [{ id: 9986, first_name: 'S6', language_code: 'en' }, 'hello'],
  ];
  for (const [who, text] of cases) {
    await reset();
    await msg(who, text);
    const cs = await calls();
    assert.equal(cs.length, 1, `${text}: exactly one Telegram call`);
    assert.equal(cs[0].method, 'sendMessage');
    assert.equal(String(cs[0].body.chat_id), String(who.id), `${text}: only to the stranger's own chat`);
    assert.equal(cs[0].body.text, PRIVATE, `${text}: the neutral reply`);
    assert.equal(cs[0].body.reply_markup, undefined, `${text}: no buttons`);
  }
  // a stale answer button: neutral popup, nothing else
  await reset();
  await tap({ id: 9987, first_name: 'S7' }, 'v:AAAAAAAAAAAA:y');
  const cb = await calls();
  assert.deepEqual(cb.map((c) => c.method), ['answerCallbackQuery']);
  assert.equal(cb[0].body.text, PRIVATE);
  // repeated messages: at most 3 replies a minute per user
  await reset();
  for (let i = 0; i < 10; i++) await msg({ id: 9988, first_name: 'S8' }, '/start');
  assert.equal(to(await calls(), 9988).length, 3, 'rate limited');
  // Mini App (menu button): valid Telegram identity, but no member → 401, no data
  const init = await initData({ id: 9989, first_name: 'S9' });
  for (const path of ['/api/me', '/api/plans']) assert.equal((await call('GET', path, { init })).status, 401);
  assert.equal(d1(`SELECT COUNT(*) AS n FROM members WHERE tg_user_id BETWEEN 9981 AND 9989`)[0].n, 0, 'no one got linked');
});

test('Mini App identity via initData (valid, tampered, wrong bot, expired)', async () => {
  const ok = await call('GET', '/api/me', { init: await initData(SAM_TG) });
  assert.equal(ok.status, 200);
  assert.equal(ok.data.me.name, 'Sam');
  assert.equal(ok.data.via, 'telegram');
  const good = await initData(SAM_TG);
  const tampered = good.replace('Sam', 'Eppu');
  assert.equal((await call('GET', '/api/me', { init: tampered })).status, 401);
  assert.equal((await call('GET', '/api/me', { init: await initData(SAM_TG, { token: '999:other-bot' }) })).status, 401);
  assert.equal((await call('GET', '/api/me', { init: await initData(SAM_TG, { authDate: 1700000000 }) })).status, 401);
});

let quickId;
test('single-question plan → DM with yes/maybe/no buttons; taps answer + notify me', async () => {
  await reset();
  quickId = await publish(quickPlan);
  let cs = await calls();
  const dm = to(cs, 7001)[0];
  assert.ok(dm, 'plan DM sent to her');
  assert.match(dm.body.text, /^🍺 Eppu ehdottaa:\n<b>Vapaa pe 18\.00\?<\/b>/);
  assert.ok(dm.body.reply_markup.inline_keyboard[0].some((b) => b.text.includes('❔')), 'maybe uses ❔');
  assert.ok(!/[💛💌💔🔁⏰🤔]/u.test(dm.body.text));
  const kb = dm.body.reply_markup.inline_keyboard;
  assert.deepEqual(kb[0].map((b) => b.callback_data), [`v:${quickId}:y`, `v:${quickId}:m`, `v:${quickId}:n`]);
  assert.ok(kb[1][0].web_app.url.endsWith(`/?tg=1&p=${quickId}`), 'Open button launches the Mini App, no token');
  assert.ok(!JSON.stringify(dm.body).includes('#k='), 'no link token in Telegram');

  await reset();
  await tap(SAM_TG, `v:${quickId}:y`);
  cs = await calls();
  assert.ok(cs.find((c) => c.method === 'answerCallbackQuery' && /Tallennettu/.test(c.body.text)));
  const edited = cs.find((c) => c.method === 'editMessageText');
  assert.match(edited.body.text, /Vastauksesi: ✅ Kyllä/);
  assert.match(edited.body.reply_markup.inline_keyboard[0][0].text, /^● /);
  assert.ok(to(cs, vars.TG_CHAT_ID)[0], 'I got the "answered" notice');
  const g = await call('GET', `/api/plans/${quickId}`, { token: EPPU });
  assert.equal(g.data.status, 'final');
  assert.ok(g.data.partnerViews?.first, 'a button tap counts as opening the plan');

  await reset();
  await tap(SAM_TG, `v:${quickId}:m`);
  cs = await calls();
  assert.equal(to(cs, vars.TG_CHAT_ID).length, 0, 'change after answering → delayed notice only');
  assert.equal((await call('GET', `/api/plans/${quickId}`, { token: EPPU })).data.status, 'updated');
});

test('callback spoofing: unknown user and the creator cannot vote', async () => {
  await reset();
  await tap({ id: 9997, first_name: 'Z' }, `v:${quickId}:n`);
  const cs = await calls();
  assert.equal(cs.filter((c) => c.method === 'editMessageText').length, 0);
  const r = await call('GET', `/api/plans/${quickId}`, { token: EPPU });
  assert.equal(r.data.responses[0].answers.t1.slots.s1, 'maybe');
});

test('multi-question plan → DM with Open (Mini App) only; answer via Mini App', async () => {
  await reset();
  const c = await call('POST', '/api/plans', { token: EPPU, body: bigPlan });
  const id = c.data.plan.id;
  const pub = await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  assert.equal(pub.data.delivered, true, 'publish reports the Telegram DM');
  const dm = to(await calls(), 7001)[0];
  const kb = dm.body.reply_markup.inline_keyboard;
  assert.equal(kb.length, 1);
  assert.ok(kb[0][0].web_app);
  const init = await initData(SAM_TG);
  const g = await call('GET', `/api/plans/${id}`, { init });
  assert.equal(g.data.role, 'answerer');
  const s = await call('POST', `/api/plans/${id}/send`, { init, body: { answers: { t1: { slots: { s1: 'yes', s2: 'no' } }, a1: { sel: ['o1'] } } } });
  assert.equal(s.data.status, 'final');
});

test('lock-in → her DM with date card + calendar button; .ics as document', async () => {
  await reset();
  const c = await call('POST', `/api/plans/${quickId}/confirm`, { token: EPPU, body: { timeId: 's1', note: 'Varaan pöydän' } });
  assert.equal(c.status, 200);
  let cs = await calls();
  const dm = to(cs, 7001)[0];
  assert.match(dm.body.text, /^🍻 Sovittu!\n<b>Vapaa pe 18\.00\?<\/b>\n/, 'status line, then the plan title');
  assert.match(dm.body.text, /📝 Varaan pöydän/, 'note is in the DM');
  assert.match(dm.body.text, /perjantai 4\. joulukuuta klo 18\.00/);
  // local APP_URL is http → the file-sending fallback; https gives a URL button (test/calendar.test.mjs)
  assert.equal(dm.body.reply_markup.inline_keyboard[0][0].callback_data, `ics:${quickId}`);
  const herIcs = (await call('GET', `/api/plans/${quickId}`, { init: await initData(SAM_TG) })).data.icsUrl;
  const icsRes = await fetch(BASE + new URL(herIcs).pathname);
  assert.equal(icsRes.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.ok((await icsRes.text()).includes('Seurana Eppu'), 'her copy of the calendar file');
  const gone = cs.find((x) => x.method === 'deleteMessages' && String(x.body.chat_id) === '7001');
  assert.ok(gone && gone.body.message_ids.length === 1, 'the plan DM is deleted (the "Sovittu!" one stays)');

  await reset();
  await tap(SAM_TG, `ics:${quickId}`);
  cs = await calls();
  const doc = cs.find((x) => x.method === 'sendDocument');
  assert.ok(doc && doc.body.text.includes('BEGIN:VCALENDAR') && doc.body.text.includes('BEGIN:VALARM'));
  assert.ok(doc.body.text.includes('vapaa-pe-18-00.ics'), 'file named after the plan');
  assert.ok(doc.body.text.includes('SUMMARY:Vapaa pe 18.00?'), '.ics title = plan title');

  await reset();
  const r = await call('POST', `/api/plans/${quickId}/ics-to-chat`, { init: await initData(SAM_TG), body: {} });
  assert.equal(r.status, 200);
  assert.ok((await calls()).find((x) => x.method === 'sendDocument'));
  // voting is locked now
  await reset();
  await tap(SAM_TG, `v:${quickId}:n`);
  assert.match((await calls()).find((x) => x.method === 'answerCallbackQuery').body.text, /ei voi enää/);
});

test('repeat Send says "päivitti vastauksensa" (coalesced and immediate), never a second "vastasi"', async () => {
  const c = await call('POST', '/api/plans', { token: EPPU, body: bigPlan });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  const init = await initData(SAM_TG);
  const answers = { t1: { slots: { s1: 'yes', s2: 'no' } }, a1: { sel: ['o1'] } };
  await reset();
  await call('POST', `/api/plans/${id}/send`, { init, body: { answers } });
  await call('POST', `/api/plans/${id}/send`, { init, body: { answers } });   // within 60 s → coalesced
  let cs = to(await calls(), vars.TG_CHAT_ID);
  assert.equal(cs.length, 1);
  assert.match(cs[0].body.text, /Sam vastasi/);
  // only this plan's notice is due: earlier runs leave delayed "muutti" notices queued (no cron runs locally)
  d1(`UPDATE responses SET notify_due_at = NULL WHERE plan_id != '${id}'; UPDATE responses SET notify_due_at = 1 WHERE plan_id = '${id}'`);
  await reset();
  await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('*/2 * * * *'));
  cs = to(await calls(), vars.TG_CHAT_ID);
  assert.equal(cs.length, 1);
  assert.match(cs[0].body.text, /Sam päivitti vastauksensa: ”Viikonloppu”/);
  d1(`UPDATE responses SET last_notified_at = 1 WHERE plan_id = '${id}'`);  // long ago → immediate
  await reset();
  await call('POST', `/api/plans/${id}/send`, { init, body: { answers } });
  cs = to(await calls(), vars.TG_CHAT_ID);
  assert.equal(cs.length, 1);
  assert.match(cs[0].body.text, /Sam päivitti vastauksensa/);
});

test('lock-in → reschedule → cancel DMs: plan title heading, activity line, new time used', async () => {
  const c = await call('POST', '/api/plans', { token: EPPU, body: bigPlan });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  await call('POST', `/api/plans/${id}/send`, { init: await initData(SAM_TG), body: { answers: { t1: { slots: { s1: 'yes', s2: 'yes' } }, a1: { sel: ['o1'] } } } });
  await reset();
  await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', activityId: 'o1', note: 'Pyyhkeet mukaan' } });
  let dm = to(await calls(), 7001)[0].body.text;
  assert.match(dm, /^🍻 Sovittu!\n<b>Viikonloppu<\/b>\n\nTekeminen: Sauna\n🗓 lauantai 5\. joulukuuta klo 12\.00\n📝 Pyyhkeet mukaan$/);
  await reset();
  const r = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's2', activityId: 'o1', note: 'Pyyhkeet mukaan' } });
  assert.equal(r.data.plan.confirmed.timeId, 's2');
  assert.equal(r.data.plan.confirmSeq, 2);
  dm = to(await calls(), 7001)[0].body.text;
  assert.match(dm, /^Uusi aika:\n<b>Viikonloppu<\/b>\n\nTekeminen: Sauna\n🗓 sunnuntai 6\. joulukuuta klo 14\.00\n📝 Pyyhkeet mukaan$/);
  await reset();
  await tap(SAM_TG, `ics:${id}`);
  const doc = (await calls()).find((x) => x.method === 'sendDocument');
  assert.ok(doc.body.text.includes('SEQUENCE:2') && doc.body.text.includes('DTSTART:20261206T120000Z'), '.ics uses the new time');
  await reset();
  await call('POST', `/api/plans/${id}/cancel`, { token: EPPU, body: {} });
  dm = to(await calls(), 7001)[0].body.text;
  assert.match(dm, /^Peruttu:\n<b>Viikonloppu<\/b>\n\nTekeminen: Sauna\n🗓 sunnuntai 6\. joulukuuta klo 14\.00$/);
});

test('reschedule and cancel DMs', async () => {
  await reset();
  await call('POST', `/api/plans/${quickId}/confirm`, { token: EPPU, body: { timeId: 's1' } });
  assert.match(to(await calls(), 7001)[0].body.text, /^Uusi aika:\n<b>Vapaa pe 18\.00\?<\/b>/);
  await reset();
  await call('POST', `/api/plans/${quickId}/cancel`, { token: EPPU, body: {} });
  assert.match(to(await calls(), 7001)[0].body.text, /^Peruttu:\n<b>Vapaa pe 18\.00\?<\/b>/);
});

test('/stop stops DMs (web link still works); /start resumes', async () => {
  await reset();
  await msg(SAM_TG, '/stop');
  assert.match(to(await calls(), 7001)[0].body.text, /ei enempää viestejä/);
  await reset();
  const c = await call('POST', '/api/plans', { token: EPPU, body: quickPlan });
  const id = c.data.plan.id;
  const pub = await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  assert.equal(pub.data.delivered, false, 'publish reports no Telegram delivery');
  assert.equal(to(await calls(), 7001).length, 0, 'no DM after /stop');
  const sam2 = await signToken(vars.TOKEN_SECRET, { memberId: sam.id, ver: sam.token_ver });
  assert.equal((await call('GET', `/api/plans/${id}`, { token: sam2 })).status, 200, 'web link works');
  await msg(SAM_TG, '/start');
  assert.equal(d1(`SELECT tg_dm FROM members WHERE id = '${sam.id}'`)[0].tg_dm, 1);
});

test('my side: once linked, my notices arrive as DMs with an Open (Mini App) button', async () => {
  const inv = await call('POST', '/api/invites', { token: EPPU, body: { memberId: eppu.id } });
  await reset();
  await msg(EPPU_TG, '/start ' + inv.data.url.split('start=')[1]);
  assert.equal(to(await calls(), 7002)[0].body.text, 'Hei Eppu! 🍺 Vastaukset ja ilmoitukset tulevat tänne.', "the proposer's own welcome");
  await reset();
  const id = await publish(quickPlan);
  await tap(SAM_TG, `v:${id}:y`);
  const cs = await calls();
  const notice = to(cs, 7002)[0];
  assert.ok(notice, 'notice went to my linked chat');
  assert.ok(notice.body.reply_markup.inline_keyboard[0][0].web_app.url.includes(`p=${id}`));
  assert.ok(!notice.body.text.includes('#k='));
  // my Mini App identity works too
  const me = await call('GET', '/api/me', { init: await initData(EPPU_TG) });
  assert.equal(me.data.me.isAdmin, true);
});

test('non-admins cannot create invites', async () => {
  const r = await call('POST', '/api/invites', { init: await initData(SAM_TG), body: { memberId: sam.id } });
  assert.equal(r.status, 403);
});

// ---------------- invites: one time + my own answer buttons ----------------
// (both members are linked by now: her chat 7001, mine 7002)
const LONG = 'Kyllä, tulen mukaan ja tuon eväät kaikil'; // exactly 40 characters
const invitePlan = (over = {}) => ({ lang: 'fi', title: 'Leffaan perjantaina?', body: {
  type: 'invite', note: 'Dune 3 Tennarissa.', answerBy: '', autoConfirm: true,
  questions: [{ id: 'q1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', start: '18:00', end: '21:00', place: 'Tennispalatsi', link: 'https://example.com/leffa' }],
    replies: [
      { id: 'r1', label: 'Kyllä, tulen mukaan!', tag: 'yes' },
      { id: 'r2', label: 'Ehkä, kerron myöhemmin', tag: 'maybe' },
      { id: 'r3', label: 'En pääse, mulla on muuta', tag: 'no' },
    ] }],
  ...over } });
const withReplies = (replies, over) => { const p = invitePlan(over); p.body.questions[0].replies = replies; return p; };
const toMe = (cs) => to(cs, 7002);

test('invite validation: 2–4 buttons, labels ≤ 40, valid tags, at least one yes, exactly one time', async () => {
  assert.equal(LONG.length, 40);
  const create = (p) => call('POST', '/api/plans', { token: EPPU, body: p });
  const publishStatus = async (p) => {
    const c = await create(p);
    if (c.status !== 201) return c.status;
    return (await call('POST', `/api/plans/${c.data.plan.id}/publish`, { token: EPPU, body: {} })).status;
  };
  const r = (id, label, tag) => ({ id, label, tag });
  assert.equal(await publishStatus(withReplies([r('r1', 'Joo', 'yes')])), 400, 'one button is not enough');
  assert.equal(await publishStatus(withReplies([r('r1', 'Ehkä', 'maybe'), r('r2', 'Ei', 'no')])), 400, 'needs a yes');
  assert.equal((await create(withReplies([1, 2, 3, 4, 5].map((i) => r('r' + i, 'x' + i, 'yes'))))).status, 400, 'max 4');
  assert.equal((await create(withReplies([r('r1', LONG + 'x', 'yes'), r('r2', 'Ei', 'no')]))).status, 400, '41 characters');
  assert.equal((await create(withReplies([r('r1', 'Joo', 'kyllä'), r('r2', 'Ei', 'no')]))).status, 400, 'unknown tag');
  const two = invitePlan(); two.body.questions[0].options.push({ id: 's2', date: '2026-12-05', start: '18:00' });
  assert.equal((await create(two)).status, 400, 'an invite has exactly one time');
  const extra = invitePlan(); extra.body.questions.push({ id: 'c1', kind: 'choice', options: [{ id: 'o1', label: 'A' }] });
  assert.equal((await create(extra)).status, 400, 'an invite has no other questions');
  assert.equal(await publishStatus(withReplies([r('r1', LONG, 'yes'), r('r2', 'Ei', 'no')])), 200, '40 characters is fine');
});

let inviteId;
test('invite DM: title, description, place, link, time, one row per button (no emoji), Open', async () => {
  await reset();
  inviteId = await publish(invitePlan());
  const dm = to(await calls(), 7001)[0];
  assert.match(dm.body.text, /^🍺 Eppu ehdottaa:\n<b>Leffaan perjantaina\?<\/b>\n\nDune 3 Tennarissa\.\n\n📍 Tennispalatsi\n🔗 https:\/\/example\.com\/leffa\n🗓 pe 4\.12\. klo 18\.00–21\.00$/);
  const kb = dm.body.reply_markup.inline_keyboard;
  assert.deepEqual(kb.slice(0, 3).map((row) => row.map((b) => [b.text, b.callback_data])), [
    [['Kyllä, tulen mukaan!', `r:${inviteId}:r1`]],
    [['Ehkä, kerron myöhemmin', `r:${inviteId}:r2`]],
    [['En pääse, mulla on muuta', `r:${inviteId}:r3`]],
  ]);
  assert.equal(kb.length, 4);
  assert.ok(kb[3][0].web_app, 'last row opens the plan');
});

test('invite buttons: answer saves + edits the message; maybe/no never lock in; my notice shows the tag', async () => {
  await reset();
  await tap(SAM_TG, `r:${inviteId}:r2`);
  let cs = await calls();
  assert.ok(cs.find((c) => c.method === 'answerCallbackQuery' && /Tallennettu/.test(c.body.text)));
  const edited = cs.find((c) => c.method === 'editMessageText');
  assert.match(edited.body.text, /\n\nVastauksesi: Ehkä, kerron myöhemmin$/, 'full label, no emoji');
  const kb = edited.body.reply_markup.inline_keyboard;
  assert.deepEqual(kb.slice(0, 3).map((row) => row[0].text), ['Kyllä, tulen mukaan!', '● Ehkä, kerron myöhemmin', 'En pääse, mulla on muuta']);
  const notice = toMe(cs)[0];
  assert.match(notice.body.text, /^<b>Sam vastasi: ”Leffaan perjantaina\?”<\/b>\n\n❔ Ehkä, kerron myöhemmin$/);
  let g = await call('GET', `/api/plans/${inviteId}`, { token: EPPU });
  assert.equal(g.data.plan.state, 'open');
  assert.deepEqual(g.data.responses[0].answers, { q1: { reply: 'r2', slots: { s1: 'maybe' } } }, 'tag drives the slot answer');
  const list = await call('GET', '/api/plans', { token: EPPU });
  assert.deepEqual(list.data.plans.find((p) => p.id === inviteId).reply, { label: 'Ehkä, kerron myöhemmin', tag: 'maybe' });

  await reset();
  await tap(SAM_TG, `r:${inviteId}:r3`);
  cs = await calls();
  assert.equal(toMe(cs).length, 0, 'a change → one delayed "muutti" notice, not now');
  g = await call('GET', `/api/plans/${inviteId}`, { token: EPPU });
  assert.equal(g.data.status, 'updated');
  assert.equal(g.data.plan.state, 'open', 'no never locks in');
  assert.ok(d1(`SELECT notify_due_at FROM responses WHERE plan_id = '${inviteId}'`)[0].notify_due_at, 'delayed notice pending');
});

test('invite auto-confirm: her yes locks it in, she gets 🍻 + calendar, I get one combined notice', async () => {
  await reset();
  await tap(SAM_TG, `r:${inviteId}:r1`);
  const cs = await calls();
  assert.ok(!cs.some((c) => c.method === 'editMessageText'), 'the plan DM is not edited…');
  assert.ok(cs.some((c) => c.method === 'deleteMessages' && String(c.body.chat_id) === '7001'), '…it goes, "Sovittu!" stays');
  const her = to(cs, 7001)[0];
  assert.match(her.body.text, /^🍻 Sovittu!\n<b>Leffaan perjantaina\?<\/b>\n\n🗓 perjantai 4\. joulukuuta klo 18\.00–21\.00\n📍 Tennispalatsi\n🔗 https:\/\/example\.com\/leffa$/);
  assert.equal(her.body.reply_markup.inline_keyboard[0][0].callback_data, `ics:${inviteId}`);
  const mine = toMe(cs);
  assert.equal(mine.length, 1, 'one notice for me, not "vastasi" + "sovittu"');
  assert.match(mine[0].body.text, /^<b>🍻 Sovittu: ”Leffaan perjantaina\?”<\/b>\nSam vastasi: ✅ Kyllä, tulen mukaan!\n🗓 pe 4\.12\. klo 18\.00–21\.00$/);
  const g = await call('GET', `/api/plans/${inviteId}`, { token: EPPU });
  assert.equal(g.data.plan.state, 'confirmed');
  assert.equal(g.data.plan.confirmSeq, 1);
  assert.equal(g.data.plan.confirmed.reply, 'Kyllä, tulen mukaan!');
  assert.equal(g.data.plan.confirmed.auto, true);
  assert.equal(g.data.plan.confirmed.place, 'Tennispalatsi');
  assert.equal(d1(`SELECT notify_due_at FROM responses WHERE plan_id = '${inviteId}'`)[0].notify_due_at, null, 'pending "muutti" cleared');

  // locked: no more changes from buttons or the app
  await reset();
  await tap(SAM_TG, `r:${inviteId}:r3`);
  assert.match((await calls()).find((x) => x.method === 'answerCallbackQuery').body.text, /ei voi enää/);
  const s = await call('POST', `/api/plans/${inviteId}/send`, { init: await initData(SAM_TG), body: { answers: { q1: { reply: 'r3' } } } });
  assert.equal(s.status, 409);
  // .ics: plan title, file named after it
  await reset();
  await tap(SAM_TG, `ics:${inviteId}`);
  const doc = (await calls()).find((x) => x.method === 'sendDocument');
  assert.ok(doc.body.text.includes('leffaan-perjantaina.ics') && doc.body.text.includes('SUMMARY:Leffaan perjantaina?'));
});

test('invite with auto-confirm off: a yes is just an answer; I lock it in myself', async () => {
  await reset();
  const id = await publish(invitePlan({ autoConfirm: false }));
  const init = await initData(SAM_TG);
  // stale / unknown button ids are dropped, not stored
  let s = await call('PUT', `/api/plans/${id}/response`, { init, body: { answers: { q1: { reply: 'zz', slots: { s1: 'yes' } } } } });
  assert.equal(s.status, 200);
  assert.deepEqual(s.data.answers, {}, 'unknown button dropped; client-sent slots ignored');
  await reset();
  s = await call('POST', `/api/plans/${id}/send`, { init, body: { answers: { q1: { reply: 'r1' } } } });
  assert.equal(s.data.status, 'final');
  assert.equal(s.data.confirmed, false);
  const cs = await calls();
  assert.match(toMe(cs)[0].body.text, /Sam vastasi: ”Leffaan perjantaina\?”<\/b>\n\n✅ Kyllä, tulen mukaan!$/);
  assert.equal(to(cs, 7001).length, 0, 'no lock-in DM');
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.plan.state, 'open');
  await reset();
  const c = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', note: 'Liput hoidettu' } });
  assert.equal(c.status, 200);
  assert.equal(c.data.plan.confirmed.reply, 'Kyllä, tulen mukaan!');
  assert.match(to(await calls(), 7001)[0].body.text, /^🍻 Sovittu!\n<b>Leffaan perjantaina\?<\/b>\n[\s\S]*📝 Liput hoidettu$/);
});

test('invite buttons: spoofing and mismatches are ignored', async () => {
  const id = await publish(invitePlan());
  await reset();
  await tap(EPPU_TG, `r:${id}:r1`);                 // the creator can't answer
  await tap(SAM_TG, `r:${id}:nope`);              // unknown button
  await tap(SAM_TG, `v:${id}:y`);                 // one-time vote on an invite
  await tap({ id: 9996, first_name: 'Z' }, `r:${id}:r1`);
  const cs = await calls();
  assert.equal(cs.filter((c) => c.method === 'editMessageText').length, 0);
  assert.equal(toMe(cs).length, 0);
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.plan.state, 'open');
  // r: on a plan that isn't an invite
  await tap(SAM_TG, `r:${quickId}:r1`);
  assert.equal((await calls()).filter((c) => c.method === 'editMessageText').length, 0);
});

test('invite via the app: Send with a yes auto-confirms (Mini App path)', async () => {
  const id = await publish(invitePlan());
  await reset();
  const s = await call('POST', `/api/plans/${id}/send`, { init: await initData(SAM_TG), body: { answers: { q1: { reply: 'r1' } } } });
  assert.equal(s.status, 200);
  assert.equal(s.data.confirmed, true);
  const cs = await calls();
  assert.match(to(cs, 7001)[0].body.text, /^🍻 Sovittu!/);
  assert.match(toMe(cs)[0].body.text, /^<b>🍻 Sovittu:/);
  assert.ok(cs.some((c) => c.method === 'deleteMessages' && String(c.body.chat_id) === '7001'), 'the invite DM is deleted');
});

test('another time allowed: "Ehdota muuta aikaa" opens the Mini App there; my notice lists her suggestions', async () => {
  const day = (n) => addDays(todayIn('Europe/Helsinki'), n);
  const inv = invitePlan();
  inv.body.questions[0].allowOther = true;
  await reset();
  const id = await publish(inv);
  const kb = to(await calls(), 7001)[0].body.reply_markup.inline_keyboard;
  assert.deepEqual(kb.map((row) => row[0].text), ['Kyllä, tulen mukaan!', 'Ehkä, kerron myöhemmin', 'En pääse, mulla on muuta', 'Ehdota muuta aikaa', 'Avaa suunnitelma']);
  assert.match(kb[3][0].web_app.url, new RegExp(`/\\?tg=1&p=${id}&s=suggest$`), 'straight to "Joku muu aika?"');

  // one suggested time: one line, then her note
  await reset();
  const init = await initData(SAM_TG);
  let s = await call('POST', `/api/plans/${id}/send`, { init, body: { answers: { q1: { reply: 'r3', sug: [{ id: 'hs1', date: day(5), start: '20:00' }], other: 'käy myöhemminkin' } } } });
  assert.equal(s.status, 200);
  let notice = toMe(await calls())[0].body.text;
  assert.match(notice, /\n❌ En pääse, mulla on muuta\n💡 Sam ehdotti: \S+ \d+\.\d+\. klo 20\.00\n<i>Lisätieto:<\/i> käy myöhemminkin$/);

  // a poll: two times → a short list; her own activity with its place
  const poll = { lang: 'fi', title: 'Viikonloppu?', body: { note: '', answerBy: '', questions: [
    { id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', date: day(3), start: '12:00' }] },
    { id: 'a1', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Sauna' }] }] } };
  const pid = await publish(poll);
  await reset();
  s = await call('POST', `/api/plans/${pid}/send`, { init, body: { answers: {
    t1: { slots: { s1: 'no' }, sug: [{ id: 'hs1', date: day(4), start: '18:00' }, { id: 'hs2', date: day(5), start: '14:00', end: '16:00' }] },
    a1: { own: [{ id: 'ho1', label: 'Keilailu', place: 'Tapiola' }] } } } });
  assert.equal(s.status, 200);
  notice = toMe(await calls())[0].body.text;
  assert.match(notice, /❌ \S+ [\d.]+ klo 12\.00\n💡 Sam ehdotti:\n• \S+ [\d.]+ klo 18\.00\n• \S+ [\d.]+ klo 14\.00–16\.00\n/);
  assert.match(notice, /\n💡 Sam ehdotti: Keilailu · 📍 Tapiola$/);
});

test('/asetukset (and /settings) opens ⚙ in the Mini App; /help lists it; /start sets the chat\'s command menu', async () => {
  await reset();
  await msg(SAM_TG, '/asetukset');
  let cs = await calls();
  let r = to(cs, 7001)[0];
  assert.equal(r.body.text, 'Asetukset: muistutukset ja kieli.');
  assert.equal(r.body.reply_markup.inline_keyboard[0][0].text, 'Avaa asetukset');
  assert.ok(r.body.reply_markup.inline_keyboard[0][0].web_app.url.endsWith('/?tg=1&s=settings'));
  await reset();
  await msg(SAM_TG, '/settings'); // the English name works in any language
  assert.ok(to(await calls(), 7001)[0].body.reply_markup.inline_keyboard[0][0].web_app.url.endsWith('&s=settings'));
  await reset();
  await msg(SAM_TG, '/help');
  assert.match(to(await calls(), 7001)[0].body.text, /\/asetukset: muistutukset ja kieli/);
  await reset();
  await msg(SAM_TG, '/start');
  cs = await calls();
  const menu = cs.find((c) => c.method === 'setMyCommands');
  assert.deepEqual(menu.body.scope, { type: 'chat', chat_id: 7001 });
  assert.deepEqual(menu.body.commands.map((c) => c.command), ['start', 'stop', 'asetukset', 'help']);
  assert.equal(menu.body.commands[2].description, 'Muistutukset ja kieli');
});

test('"Sulje suunnitelma": nothing is sent to her; her old buttons say it can\'t be answered any more', async () => {
  await reset();
  const id = await publish(quickPlan);
  await tap(SAM_TG, `v:${id}:n`);
  await reset();
  const c = await call('POST', `/api/plans/${id}/close`, { token: EPPU, body: {} });
  assert.equal(c.status, 200);
  const cc = await calls();
  assert.equal(cc.filter((x) => x.method === 'sendMessage').length, 0, 'no message to anyone');
  assert.deepEqual(cc.filter((x) => x.method === 'editMessageReplyMarkup').map((x) => x.body.reply_markup.inline_keyboard.map((r) => r[0].text)), [['Avaa suunnitelma']], 'her plan DM: answer buttons gone, "Avaa" stays');
  await tap(SAM_TG, `v:${id}:y`);
  const cs = await calls();
  assert.ok(cs.find((x) => x.method === 'answerCallbackQuery' && x.body.text === 'Tähän ei voi enää vastata.'));
  assert.equal(toMe(cs).length, 0);
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.plan.state, 'closed');
});

test('invite reschedule: edit the one time + place/link → "Uusi aika:" DM, same .ics event with higher SEQUENCE', async () => {
  // inviteId was auto-confirmed above (seq 1): pe 4.12. 18.00–21.00, Tennispalatsi
  const moved = { date: '2026-12-11', start: '19:00', end: '22:00', place: 'Maxim', link: 'https://example.com/uusi' };
  const open = await publish(invitePlan());
  assert.equal((await call('POST', `/api/plans/${open}/confirm`, { token: EPPU, body: { timeId: 's1', slot: moved } })).status, 409, 'not before it is locked in');
  assert.equal((await call('POST', `/api/plans/${quickId}/confirm`, { token: EPPU, body: { timeId: 's1', slot: moved } })).status, 400, 'only invites take a new time');
  for (const bad of [{ ...moved, date: '2026-13-40' }, { ...moved, start: '' }, { ...moved, link: 'http://example.com' }]) {
    assert.equal((await call('POST', `/api/plans/${inviteId}/confirm`, { token: EPPU, body: { timeId: 's1', slot: bad } })).status, 400);
  }
  const herInit = await initData(SAM_TG);
  assert.equal((await call('POST', `/api/plans/${inviteId}/confirm`, { init: herInit, body: { timeId: 's1', slot: moved } })).status, 403, 'only the creator');

  await reset();
  const r = await call('POST', `/api/plans/${inviteId}/confirm`, { token: EPPU, body: { timeId: 's1', slot: moved, note: 'Uudet liput' } });
  assert.equal(r.status, 200);
  const c = r.data.plan.confirmed;
  assert.equal(r.data.plan.confirmSeq, 2);
  assert.deepEqual([c.date, c.start, c.end, c.place, c.link, c.reply], ['2026-12-11', '19:00', '22:00', 'Maxim', 'https://example.com/uusi', 'Kyllä, tulen mukaan!']);
  assert.deepEqual(r.data.plan.body.questions[0].options[0], { id: 's1', date: '2026-12-11', start: '19:00', end: '22:00' }, 'the invite itself moved too');
  assert.deepEqual([r.data.plan.body.place, r.data.plan.body.link], ['Maxim', 'https://example.com/uusi'], 'place/link are the shared ones');
  assert.equal(r.data.plan.body.questions[0].replies.length, 3, 'buttons kept');
  const dm = to(await calls(), 7001)[0];
  assert.match(dm.body.text, /^Uusi aika:\n<b>Leffaan perjantaina\?<\/b>\n\n🗓 perjantai 11\. joulukuuta klo 19\.00–22\.00\n📍 Maxim\n🔗 https:\/\/example\.com\/uusi\n📝 Uudet liput$/);
  assert.equal(dm.body.reply_markup.inline_keyboard[0][0].callback_data, `ics:${inviteId}`, 'calendar button');
  const calUrl = (await call('GET', `/api/plans/${inviteId}`, { token: EPPU })).data.icsUrl;
  const calText = await (await fetch(BASE + new URL(calUrl).pathname)).text();
  assert.ok(calText.includes('SEQUENCE:2') && calText.includes('DTSTART:20261211T170000Z'), 'the same URL serves the rescheduled event');

  await reset();
  await tap(SAM_TG, `ics:${inviteId}`);
  const ics = (await calls()).find((x) => x.method === 'sendDocument').body.text;
  assert.ok(ics.includes(`UID:${inviteId}@dates`), 'same event');
  assert.ok(ics.includes('SEQUENCE:2'), 'higher SEQUENCE');
  assert.ok(ics.includes('DTSTART:20261211T170000Z') && ics.includes('DTEND:20261211T200000Z'), 'new time (Helsinki → UTC)');
  assert.ok(ics.includes('LOCATION:Maxim'));

  // without place/link: they're cleared, not kept
  await reset();
  const r2 = await call('POST', `/api/plans/${inviteId}/confirm`, { token: EPPU, body: { timeId: 's1', slot: { date: '2026-12-12', start: '18:00' } } });
  assert.equal(r2.data.plan.confirmSeq, 3);
  assert.equal(r2.data.plan.confirmed.place, '');
  assert.match(to(await calls(), 7001)[0].body.text, /^Uusi aika:\n<b>Leffaan perjantaina\?<\/b>\n\n🗓 lauantai 12\. joulukuuta klo 18\.00$/);
});

test('shared place/link: once per plan; a time can override; an activity place wins', async () => {
  const plan = { lang: 'fi', title: 'Brunssi?', body: { note: 'Herätään rauhassa.', answerBy: '', place: 'Kahvila Regatta', link: 'https://example.com/regatta', questions: [
    { id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-05', start: '11:00' }, { id: 's2', date: '2026-12-06', start: '11:30', place: 'Meillä', note: 'Minä teen pannarit' }] },
    { id: 'a1', kind: 'choice', role: 'activity', options: [{ id: 'o1', label: 'Sauna', place: 'Allas Sea Pool' }, { id: 'o2', label: 'Kävely' }] }] } };
  const bad = structuredClone(plan); bad.body.link = 'http://example.com';
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: bad })).status, 400, 'shared link must be https');
  const long = structuredClone(plan); long.body.place = 'x'.repeat(121);
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: long })).status, 400, 'shared place length capped');

  await reset();
  const id = await publish(plan);
  const dm = to(await calls(), 7001)[0];
  assert.match(dm.body.text, /^🍺 Eppu ehdottaa:\n<b>Brunssi\?<\/b>\n\nHerätään rauhassa\.\n\n📍 Kahvila Regatta\n🔗 https:\/\/example\.com\/regatta$/, 'shared place/link once in the DM');
  const g = await call('GET', `/api/plans/${id}`, { token: EPPU });
  assert.deepEqual([g.data.plan.body.place, g.data.plan.body.link], ['Kahvila Regatta', 'https://example.com/regatta']);
  await call('POST', `/api/plans/${id}/send`, { init: await initData(SAM_TG), body: { answers: { t1: { slots: { s1: 'yes', s2: 'yes' } }, a1: { sel: ['o2'] } } } });
  const lock = async (timeId, activityId) => (await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId, activityId } })).data.plan.confirmed;
  let c = await lock('s1', 'o2');
  assert.deepEqual([c.place, c.link], ['Kahvila Regatta', 'https://example.com/regatta'], 'a time without its own → shared');
  c = await lock('s2', 'o2');
  assert.deepEqual([c.place, c.link, c.slotNote], ['Meillä', 'https://example.com/regatta', 'Minä teen pannarit'], "the time's own place wins; link still shared");
  c = await lock('s1', 'o1');
  assert.equal(c.place, 'Allas Sea Pool', "the activity's own place wins");
  await reset();
  await tap(SAM_TG, `ics:${id}`);
  assert.ok((await calls()).find((x) => x.method === 'sendDocument').body.text.includes('LOCATION:Allas Sea Pool'));

  // an invite with the shared place/link (new builder format): DM + auto-confirm use them
  const inv = invitePlan();
  delete inv.body.questions[0].options[0].place; delete inv.body.questions[0].options[0].link;
  Object.assign(inv.body, { place: 'Kino Engel', link: 'https://example.com/engel' });
  await reset();
  const invId = await publish(inv);
  assert.match(to(await calls(), 7001)[0].body.text, /\n\n📍 Kino Engel\n🔗 https:\/\/example\.com\/engel\n🗓 pe 4\.12\. klo 18\.00–21\.00$/);
  await reset();
  await tap(SAM_TG, `r:${invId}:r1`);
  const conf = (await call('GET', `/api/plans/${invId}`, { token: EPPU })).data.plan.confirmed;
  assert.deepEqual([conf.place, conf.link], ['Kino Engel', 'https://example.com/engel']);
  assert.match(to(await calls(), 7001)[0].body.text, /📍 Kino Engel\n🔗 https:\/\/example\.com\/engel$/);
});

test('invites: a new one revokes the earlier unused ones; expiry in /api/me; linked members need confirmation', async () => {
  // Sam is connected (chat 7001) at this point
  const linked = await call('POST', '/api/invites', { token: EPPU, body: { memberId: sam.id } });
  assert.equal(linked.status, 409, 'already connected: needs replace: true');
  assert.equal(linked.data.error, 'already_linked');
  const first = await call('POST', '/api/invites', { token: EPPU, body: { memberId: sam.id, replace: true } });
  const second = await call('POST', '/api/invites', { token: EPPU, body: { memberId: sam.id, replace: true } });
  assert.equal(second.status, 200);
  assert.ok(second.data.expiresAt > Date.now() + 6 * 24 * 3600e3);
  let me = await call('GET', '/api/me', { token: EPPU });
  assert.equal(me.data.partner.telegram.inviteExpiresAt, second.data.expiresAt, 'Settings shows the current invite');
  assert.equal(d1(`SELECT COUNT(*) AS n FROM tg_invites WHERE member_id = '${sam.id}' AND used_at IS NULL`)[0].n, 1, 'only the latest unused invite exists');
  await reset();
  await msg(SAM_TG, '/start ' + first.data.url.split('start=')[1]);
  assert.match(to(await calls(), 7001)[0].body.text, /ei kelpaa/, 'the earlier invite no longer works');
  await reset();
  await msg(SAM_TG, '/start ' + second.data.url.split('start=')[1]);
  assert.match(to(await calls(), 7001)[0].body.text, /Hei Sam/, 'the latest one works');
  me = await call('GET', '/api/me', { token: EPPU });
  assert.equal(me.data.partner.telegram.inviteExpiresAt, null, 'used → no current invite');
  // not for her: she isn't an admin, and her /api/me has no invite info
  const hers = await call('GET', '/api/me', { init: await initData(SAM_TG) });
  assert.equal(hers.data.partner.telegram.inviteExpiresAt, undefined);
});

// ---------------- observability: delivery per plan and "Avattu" ----------------
const failChat = (chat_id, error_code, description) =>
  fetch(MOCK + '/__fail', { method: 'POST', body: JSON.stringify({ chat_id, error_code, description }) });

test('delivery per plan: sent; blocked turns her messages off until /start; failed; none; older plans', async () => {
  await reset();
  const sent = await publish(quickPlan);
  let g = await call('GET', `/api/plans/${sent}`, { token: EPPU });
  assert.equal(g.data.delivery.status, 'sent');
  assert.ok(Math.abs(g.data.delivery.at - Date.now()) < 60000);
  d1(`UPDATE responses SET dm_status = NULL, dm_at = NULL WHERE plan_id = '${sent}'`); // sent before this was recorded
  assert.equal((await call('GET', `/api/plans/${sent}?poll=1`, { token: EPPU })).data.delivery.status, 'sent', 'falls back to the stored bot message');

  await reset();
  await failChat(7001, 403, 'Forbidden: bot was blocked by the user');
  const blocked = await publish(quickPlan);
  assert.equal((await call('GET', `/api/plans/${blocked}`, { token: EPPU })).data.delivery.status, 'blocked');
  const row = d1(`SELECT tg_dm, tg_blocked_at FROM members WHERE id = '${sam.id}'`)[0];
  assert.equal(row.tg_dm, 0, 'her messages are off');
  assert.ok(row.tg_blocked_at);
  let me = await call('GET', '/api/me', { token: EPPU });
  assert.deepEqual([me.data.partner.telegram.dm, me.data.partner.telegram.blocked], [false, true], 'Settings / send dialog know');

  await reset();
  const none = await publish(quickPlan);
  assert.equal(to(await calls(), 7001).length, 0, 'not tried again while off');
  assert.equal((await call('GET', `/api/plans/${none}`, { token: EPPU })).data.delivery.status, 'none');

  await msg(SAM_TG, '/start'); // she talks to the bot again
  me = await call('GET', '/api/me', { token: EPPU });
  assert.deepEqual([me.data.partner.telegram.dm, me.data.partner.telegram.blocked], [true, false]);

  await reset();
  await failChat(7001, 400, 'Bad Request: chat not found');
  const failed = await publish(quickPlan);
  assert.equal((await call('GET', `/api/plans/${failed}`, { token: EPPU })).data.delivery.status, 'failed');
  assert.equal(d1(`SELECT tg_dm FROM members WHERE id = '${sam.id}'`)[0].tg_dm, 1, 'other failures leave her messages on');
  await reset();
});

test('"Avattu": first/last open, throttled, background refresh ignored, mutual "näki vastauksesi"', async () => {
  const id = await publish(quickPlan);
  const view = (who) => d1(`SELECT first_at, last_at FROM plan_views WHERE plan_id = '${id}' AND member_id = '${who}'`)[0];
  let g = await call('GET', `/api/plans/${id}`, { token: EPPU });
  assert.equal(g.data.partnerViews, null, 'she has not opened it');
  const itemOf = async () => (await call('GET', '/api/plans', { token: EPPU })).data.plans.find((p) => p.id === id);
  assert.equal((await itemOf()).seenAt, null);

  const init = await initData(SAM_TG);
  await call('GET', `/api/plans/${id}`, { init }); // she opens it in the Mini App
  const v1 = view(sam.id);
  assert.ok(v1 && v1.first_at === v1.last_at);
  g = await call('GET', `/api/plans/${id}?poll=1`, { token: EPPU });
  assert.deepEqual(g.data.partnerViews, { first: v1.first_at, last: v1.last_at });
  assert.equal((await itemOf()).seenAt, v1.first_at, 'overview: "Avattu …"');

  await call('GET', `/api/plans/${id}`, { init });
  assert.deepEqual(view(sam.id), v1, 'no write within 5 minutes');
  d1(`UPDATE plan_views SET first_at = first_at - 360000, last_at = last_at - 360000 WHERE plan_id = '${id}' AND member_id = '${sam.id}'`);
  await call('GET', `/api/plans/${id}`, { init });
  const v2 = view(sam.id);
  assert.equal(v2.first_at, v1.first_at - 360000, 'first open kept');
  assert.ok(v2.last_at >= v1.last_at, 'last open moved after 5 minutes');

  // mutual: she sees when I opened the plan after her answer
  await tap(SAM_TG, `v:${id}:y`); // her answer (sent)
  assert.equal((await call('GET', `/api/plans/${id}`, { init })).data.seenByCreatorAt, null, 'I have not looked since');
  const mineBefore = view(eppu.id);
  await call('GET', `/api/plans/${id}?poll=1`, { token: EPPU });
  assert.deepEqual(view(eppu.id), mineBefore, 'background refresh is not an open');
  await call('GET', `/api/plans/${id}`, { token: EPPU }); // I open it (within 5 min of my last look, but she answered since)
  const seen = (await call('GET', `/api/plans/${id}`, { init })).data.seenByCreatorAt;
  assert.ok(seen && seen >= d1(`SELECT sent_at FROM responses WHERE plan_id = '${id}' AND member_id = '${sam.id}'`)[0].sent_at);
  assert.equal((await call('GET', `/api/plans/${id}`, { init })).data.partnerViews, undefined, 'she sees only "näki vastauksesi", not my view log');

  await call('DELETE', `/api/plans/${id}`, { token: EPPU });
  assert.equal(d1(`SELECT COUNT(*) AS n FROM plan_views WHERE plan_id = '${id}'`)[0].n, 0, 'deleted with the plan');
});

// ---------------- lightweight formatting ----------------
test('formatting: plan and lock-in messages use b/i/s/a only (no previews), .ics is plain text, caps count visible text', async () => {
  const note = '**Tärkeää:** liput _mulla_ ~~ehkä~~ [Finnkino](https://www.finnkino.fi/x_y) <script>alert(1)</script>\n- popcornit\n- ~~nachot~~';
  const plan = { lang: 'fi', title: 'Muotoiltu <b>otsikko</b>', body: { note, answerBy: '', questions: [
    { id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', start: '18:00', note: 'Ovet *klo 17*' }] }] } };
  await reset();
  const id = await publish(plan);
  const dm = to(await calls(), 7001)[0];
  assert.ok(dm.body.text.includes('<b>Muotoiltu &lt;b&gt;otsikko&lt;/b&gt;</b>'), 'title stays plain (escaped)');
  assert.ok(dm.body.text.includes('<b>Tärkeää:</b> liput <i>mulla</i> <s>ehkä</s> <a href="https://www.finnkino.fi/x_y">Finnkino</a> &lt;script&gt;alert(1)&lt;/script&gt;\n• popcornit\n• <s>nachot</s>'), dm.body.text);
  assert.equal(dm.body.parse_mode, 'HTML');
  assert.equal(dm.body.link_preview_options?.is_disabled, true, 'no link previews on plan messages');

  // her answer, then a formatted lock-in note
  await call('POST', `/api/plans/${id}/send`, { init: await initData(SAM_TG), body: { answers: { t1: { slots: { s1: 'yes' } } } } });
  await reset();
  await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', note: 'Varaan **pöydän**: [ravintola](https://ravintola.fi/a_b)' } });
  const lock = to(await calls(), 7001)[0].body.text;
  assert.ok(lock.includes('📝 Varaan <b>pöydän</b>: <a href="https://ravintola.fi/a_b">ravintola</a>'), lock);
  assert.ok(lock.includes('📝 Ovet <i>klo 17</i>'), 'option note formatted too');

  // .ics: plain text, links as "text (url)"
  const icsUrl = (await call('GET', `/api/plans/${id}?poll=1`, { token: EPPU })).data.icsUrl;
  const ics = (await (await fetch(BASE + new URL(icsUrl).pathname)).text()).replace(/\r\n /g, '');
  assert.ok(ics.includes('Varaan pöydän: ravintola (https://ravintola.fi/a_b)'), ics);
  assert.ok(!/\*\*|\]\(/.test(ics), 'no markers in the calendar file');

  // caps: visible text (markers / link URLs don't count), raw text at most 3×
  const withNote = (n) => ({ lang: 'fi', title: 'Raja', body: { note: n, answerBy: '', questions: [] } });
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: withNote('**' + 'a'.repeat(500) + '**') })).status, 201, '500 visible + markers is fine');
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: withNote('[' + 'a'.repeat(100) + '](https://ex.com/' + 'p'.repeat(400) + ')') })).status, 201, 'long link URL does not count');
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: withNote('a'.repeat(501)) })).status, 400, 'over 500 visible');
  assert.equal((await call('POST', '/api/plans', { token: EPPU, body: withNote('**'.repeat(800)) })).status, 400, 'raw text over 3× the cap');
});

test('my notices open the app with my full access (Mini App when connected, else a full link)', async () => {
  const { verifyToken } = await import('../src/token.js');
  // not connected (like staging): the fallback chat gets a link with my *full* access, not a plan-scoped one
  d1(`UPDATE members SET tg_dm = 0 WHERE id = '${eppu.id}'`);
  try {
    const id = await publish(quickPlan);
    await reset();
    await tap(SAM_TG, `v:${id}:y`);
    const notice = to(await calls(), vars.TG_CHAT_ID)[0];
    const url = notice.body.reply_markup?.inline_keyboard?.[0]?.[0]?.url || notice.body.text.match(/https?:\/\/\S+/)[0];
    const hp = new URLSearchParams(url.split('#')[1]);
    assert.equal(hp.get('p'), id);
    const claim = await verifyToken(vars.TOKEN_SECRET, hp.get('k'));
    assert.deepEqual([claim.memberId, claim.scope], [eppu.id, '*'], 'full access, so the plan page has a way back');
  } finally {
    d1(`UPDATE members SET tg_dm = 1 WHERE id = '${eppu.id}'`);
  }
  // connected: the Mini App, no token in Telegram
  const id2 = await publish(quickPlan);
  await reset();
  await tap(SAM_TG, `v:${id2}:y`);
  const btn = to(await calls(), 7002)[0].body.reply_markup.inline_keyboard[0][0];
  assert.ok(btn.web_app?.url.endsWith(`/?tg=1&p=${id2}`) && !JSON.stringify(btn).includes('#k='));
});
