// The Telegram chats kept in sync with plan state (src/telegram/sync.js), against `wrangler dev` and
// the mock Telegram API. Own pair: Eppu (creator) in chat 7401, Sam in chat 7402.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';
import { todayIn, addDays } from '../public/js/shared/fmt.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const MOCK = process.env.MOCK || 'http://127.0.0.1:8789';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
const cleanup = `DELETE FROM tg_messages WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairSyncTest');
  DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairSyncTest');
  DELETE FROM plans WHERE pair_id = 'pairSyncTest';`;
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairSyncTest', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('syncTestEppu', 'pairSyncTest', 'Eppu', 1, 0, 9700000000000), ('syncTestSam', 'pairSyncTest', 'Sam', 0, 0, 9700000000001);
    UPDATE members SET tg_user_id = 7401, tg_chat_id = 7401, tg_dm = 1, lang = NULL, reminders = '{"on":false,"at":[]}' WHERE id = 'syncTestEppu';
    UPDATE members SET tg_user_id = 7402, tg_chat_id = 7402, tg_dm = 1, lang = NULL, reminders = '{"on":false,"at":[]}' WHERE id = 'syncTestSam';
    ${cleanup}`);
after(() => d1(cleanup));
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'syncTestEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'syncTestSam', ver: 1 });
const SAM_TG = { id: 7402, first_name: 'Sam' };

async function call(method, path, { token, body, headers = {} } = {}) {
  const h = { 'cf-connecting-ip': '198.51.100.11', ...headers };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const reset = () => fetch(MOCK + '/__reset', { method: 'POST' });
const failNext = (f) => fetch(MOCK + '/__fail', { method: 'POST', body: JSON.stringify(f) });
/** Wait until the Worker's background work is done: no new call to the mock Telegram API for 0.7 s. */
async function quiet() {
  const t0 = Date.now();
  let last = -1, since = t0;
  while (Date.now() - t0 < 8000) {
    await new Promise((r) => setTimeout(r, 250));
    const n = (await (await fetch(MOCK + '/__calls')).json()).length;
    if (n !== last) { last = n; since = Date.now(); } else if (Date.now() - since >= 700 && Date.now() - t0 >= 900) break;
  }
  return (await fetch(MOCK + '/__calls')).json();
}
const inChat = (cs, chat, method) => cs.filter((c) => c.method === method && String(c.body.chat_id) === String(chat));
const deletedIn = (cs, chat) => inChat(cs, chat, 'deleteMessages').flatMap((c) => c.body.message_ids);
const rows = (id) => d1(`SELECT chat_id, message_id, kind, seq FROM tg_messages WHERE plan_id = '${id}' ORDER BY created_at`);
const cron = async (expr) => { await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent(expr)); return quiet(); };
const hook = (update) => call('POST', '/tg/webhook', { body: { update_id: Math.floor(Math.random() * 1e9), ...update }, headers: { 'x-telegram-bot-api-secret-token': vars.TG_WEBHOOK_SECRET } });
const tap = (from, data, messageId) => hook({ callback_query: { id: 'cq' + Math.random(), from, data, message: { message_id: messageId, chat: { id: from.id, type: 'private' } } } });
const day = (n) => addDays(todayIn('Europe/Helsinki'), n);

/** Published one-time plan (her DM with yes / maybe / no) → id and her plan message id. */
async function published(title = 'Sauna?', date = day(5)) {
  await reset();
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title, body: { note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date, start: '18:00' }] }] } } });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  const cs = await quiet();
  return { id, planMsg: cs.find((x) => x.method === 'sendMessage' && x.body.chat_id === 7402) && rows(id).find((r) => r.kind === 'plan').message_id };
}
const answer = (id) => call('POST', `/api/plans/${id}/send`, { token: SAM, body: { answers: { t1: { slots: { s1: 'yes' } } } } });
const lockIn = (id) => call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1' } });

test('lock-in: her plan DM is deleted, "🍻 Sovittu!" stays; my notice stays', async () => {
  const { id, planMsg } = await published();
  await answer(id);
  await quiet();
  assert.deepEqual(rows(id).map((r) => [r.chat_id, r.kind]), [[7402, 'plan'], [7401, 'notice']], 'both tracked');
  await reset();
  await lockIn(id);
  const cs = await quiet();
  assert.deepEqual(deletedIn(cs, 7402), [planMsg]);
  assert.deepEqual(deletedIn(cs, 7401), [], 'my notice stays');
  assert.deepEqual(rows(id).map((r) => [r.chat_id, r.kind, r.seq]).sort(), [[7401, 'notice', 0], [7402, 'date', 1]]);
});

test('reschedule: only the newest time stays, and the reminders sent for the old time go', async () => {
  const { id } = await published();
  await answer(id);
  await lockIn(id);
  await quiet();
  const sovittu = rows(id).find((r) => r.kind === 'date').message_id;
  d1(`INSERT INTO tg_messages (chat_id, message_id, plan_id, member_id, kind, seq, created_at, ends_at) VALUES (7402, 990001, '${id}', 'syncTestSam', 'reminder', 1, ${Date.now()}, ${Date.now() + 9e8})`);
  await reset();
  await lockIn(id); // "Vaihda aikaa" → seq 2
  const cs = await quiet();
  assert.match(inChat(cs, 7402, 'sendMessage')[0].body.text, /^Uusi aika:/);
  assert.deepEqual(deletedIn(cs, 7402).sort(), [990001, sovittu].sort());
  assert.deepEqual(rows(id).filter((r) => r.chat_id === 7402).map((r) => [r.kind, r.seq]), [['date', 2]]);
});

test('cancel: everything earlier goes, "Peruttu" stays (my notices too)', async () => {
  const { id } = await published();
  await answer(id);
  await lockIn(id);
  await quiet();
  const sovittu = rows(id).find((r) => r.kind === 'date').message_id;
  await reset();
  await call('POST', `/api/plans/${id}/cancel`, { token: EPPU, body: {} });
  const cs = await quiet();
  assert.match(inChat(cs, 7402, 'sendMessage')[0].body.text, /^Peruttu:/);
  assert.deepEqual(deletedIn(cs, 7402), [sovittu]);
  assert.deepEqual(rows(id).map((r) => [r.chat_id, r.kind]).sort(), [[7401, 'notice'], [7402, 'date']]);
});

test('older than 47 h: edited to a neutral line without buttons (a document via its caption)', async () => {
  const { id, planMsg } = await published();
  await answer(id);
  d1(`UPDATE tg_messages SET created_at = ${Date.now() - 48 * 3600e3} WHERE plan_id = '${id}' AND kind = 'plan'`);
  await reset();
  await lockIn(id);
  let cs = await quiet();
  assert.deepEqual(deletedIn(cs, 7402), [], 'too old to delete');
  const e = inChat(cs, 7402, 'editMessageText').find((x) => x.body.message_id === planMsg);
  assert.equal(e.body.text, 'Tästä on sovittu, katso uusin viesti.');
  assert.deepEqual(e.body.reply_markup, { inline_keyboard: [] });
  d1(`INSERT INTO tg_messages (chat_id, message_id, plan_id, member_id, kind, seq, created_at) VALUES (7402, 990002, '${id}', 'syncTestSam', 'ics', 1, ${Date.now() - 50 * 3600e3})`);
  await reset();
  await lockIn(id);
  cs = await quiet();
  const cap = inChat(cs, 7402, 'editMessageCaption').find((x) => x.body.message_id === 990002);
  assert.equal(cap.body.caption, 'Aika muuttui, katso uusin viesti.', 'the .ics file: its caption');
});

test('a delete Telegram refuses → edited instead; a blocked bot → skipped, no retry', async () => {
  const { id, planMsg } = await published();
  await answer(id);
  await quiet();
  await reset();
  await failNext({ chat_id: 7402, method: 'deleteMessages', error_code: 400, description: "Bad Request: message can't be deleted" });
  await lockIn(id);
  let cs = await quiet();
  assert.equal(inChat(cs, 7402, 'editMessageText').find((x) => x.body.message_id === planMsg).body.text, 'Tästä on sovittu, katso uusin viesti.');

  const p2 = await published('Toinen');
  await answer(p2.id);
  await quiet();
  await reset();
  await failNext({ chat_id: 7402, error_code: 403, description: 'Forbidden: bot was blocked by the user' });
  await call('DELETE', `/api/plans/${p2.id}`, { token: EPPU });
  cs = await quiet();
  assert.equal(inChat(cs, 7402, 'deleteMessages').length, 1, 'tried once');
  assert.equal(inChat(cs, 7402, 'editMessageText').length, 0, 'no edits after "blocked"');
  assert.deepEqual(rows(p2.id), [], 'forgotten: never retried');
  d1(`UPDATE members SET tg_dm = 1, tg_blocked_at = NULL WHERE id = 'syncTestSam'`);
});

test('delete an open plan: all its messages go, in both chats', async () => {
  const { id, planMsg } = await published();
  await answer(id);
  await quiet();
  const notice = rows(id).find((r) => r.kind === 'notice').message_id;
  await reset();
  assert.equal((await call('DELETE', `/api/plans/${id}`, { token: EPPU })).status, 200);
  const cs = await quiet();
  assert.deepEqual(deletedIn(cs, 7402), [planMsg]);
  assert.deepEqual(deletedIn(cs, 7401), [notice]);
  assert.equal(inChat(cs, 7402, 'sendMessage').length, 0, 'nothing sent to her');
  assert.deepEqual(rows(id), []);
});

test('delete a locked-in, upcoming plan: cancelled first ("Peruttu"), hidden; its calendar file cancels; gone a day after', async () => {
  const { id } = await published('Leffa');
  await answer(id);
  await lockIn(id);
  await quiet();
  const ics = (await call('GET', `/api/plans/${id}`, { token: SAM })).data.icsUrl;
  const card = (await call('POST', `/api/plans/${id}/card-link`, { token: EPPU, body: {} })).data.url;
  const cardToken = new URLSearchParams(card.split('#')[1]).get('c');
  const sovittu = rows(id).find((r) => r.kind === 'date').message_id;
  const notice = rows(id).find((r) => r.kind === 'notice').message_id;
  await reset();
  assert.equal((await call('DELETE', `/api/plans/${id}`, { token: EPPU })).status, 200);
  const cs = await quiet();
  assert.match(inChat(cs, 7402, 'sendMessage')[0].body.text, /^Peruttu:/, 'she gets "Peruttu"');
  assert.deepEqual(deletedIn(cs, 7402), [sovittu]);
  assert.deepEqual(deletedIn(cs, 7401), [notice]);
  assert.deepEqual(rows(id).map((r) => [r.chat_id, r.kind]), [[7402, 'date']], 'only "Peruttu" left');
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).status, 404, 'gone from the app');
  assert.ok(!(await call('GET', '/api/plans', { token: SAM })).data.plans.some((p) => p.id === id), 'and from her list');
  const file = await fetch(ics, { headers: { 'cf-connecting-ip': '198.51.100.12' } });
  assert.equal(file.status, 200);
  assert.match(await file.text(), /METHOD:CANCEL[\s\S]*STATUS:CANCELLED/, 'the calendar link cancels the event');
  assert.equal((await call('GET', '/api/card', { headers: { 'x-card-token': cardToken, 'cf-connecting-ip': '198.51.100.12' } })).data.card.state, 'cancelled');

  d1(`UPDATE plans SET confirmed_start = ${Date.now() - 2 * 86400e3} WHERE id = '${id}'`); // its time has passed
  await cron('0 5 * * *');
  assert.equal(d1(`SELECT COUNT(*) AS n FROM plans WHERE id = '${id}'`)[0].n, 0, 'purged');
  assert.equal((await fetch(ics, { headers: { 'cf-connecting-ip': '198.51.100.12' } })).status, 404);
  assert.equal((await call('GET', '/api/card', { headers: { 'x-card-token': cardToken, 'cf-connecting-ip': '198.51.100.12' } })).status, 404, 'the neutral invalid-link page');
});

test('expired (daily cron): her plan DM loses its answer buttons, "Avaa suunnitelma" stays', async () => {
  const { id, planMsg } = await published('Mennyt', day(-1));
  await reset();
  await cron('0 5 * * *');
  const cs = await quiet();
  const e = inChat(cs, 7402, 'editMessageReplyMarkup').find((x) => x.body.message_id === planMsg);
  assert.deepEqual(e.body.reply_markup.inline_keyboard.map((r) => r[0].text), ['Avaa suunnitelma']);
  assert.equal((await call('GET', `/api/plans/${id}`, { token: EPPU })).data.plan.state, 'expired');
});

test('reminders go once their plan has ended (2-minute cron); an idle run touches nothing', async () => {
  const { id } = await published();
  d1(`INSERT INTO tg_messages (chat_id, message_id, plan_id, member_id, kind, seq, created_at, ends_at) VALUES
      (7402, 990003, '${id}', 'syncTestSam', 'reminder', 1, ${Date.now() - 3 * 3600e3}, ${Date.now() - 60e3}),
      (7401, 990004, '${id}', 'syncTestEppu', 'reminder', 1, ${Date.now() - 3 * 3600e3}, ${Date.now() + 3600e3})`);
  await reset();
  let cs = await cron('*/2 * * * *');
  assert.deepEqual(deletedIn(cs, 7402), [990003], 'ended');
  assert.deepEqual(deletedIn(cs, 7401), [], 'not ended yet');
  await reset();
  cs = await cron('*/2 * * * *');
  assert.equal(cs.filter((c) => [7401, 7402].includes(c.body.chat_id)).length, 0, 'nothing to do: no calls');
});

test('my notices: a newer one about the same plan replaces the older', async () => {
  const { id } = await published();
  await answer(id);
  await quiet();
  const first = rows(id).find((r) => r.kind === 'notice').message_id;
  await answer(id); // a repeat Send within a minute: one delayed "päivitti" notice
  d1(`UPDATE responses SET notify_due_at = ${Date.now() - 1000} WHERE plan_id = '${id}'`);
  await reset();
  const cs = await cron('*/2 * * * *');
  assert.match(inChat(cs, 7401, 'sendMessage')[0].body.text, /päivitti vastauksensa/);
  assert.deepEqual(deletedIn(cs, 7401), [first]);
  assert.equal(rows(id).filter((r) => r.kind === 'notice').length, 1);
});

test('a tap on an old message: deleted plan → popup and no buttons; finished plan → popup, "Avaa" stays', async () => {
  await reset();
  await tap(SAM_TG, 'v:AAAAAAAAAAAA:y', 4242); // a plan deleted long ago (an untracked message)
  let cs = await quiet();
  assert.equal(cs.find((c) => c.method === 'answerCallbackQuery').body.text, 'Tätä suunnitelmaa ei enää ole.');
  assert.deepEqual(inChat(cs, 7402, 'editMessageReplyMarkup')[0].body, { chat_id: 7402, message_id: 4242, reply_markup: { inline_keyboard: [] } });

  const { id } = await published();
  await answer(id);
  await call('POST', `/api/plans/${id}/close`, { token: EPPU, body: {} });
  await quiet();
  await reset();
  await tap(SAM_TG, `v:${id}:n`, 4243);
  cs = await quiet();
  assert.equal(cs.find((c) => c.method === 'answerCallbackQuery').body.text, 'Tähän ei voi enää vastata.');
  assert.deepEqual(inChat(cs, 7402, 'editMessageReplyMarkup')[0].body.reply_markup.inline_keyboard.map((r) => r[0].text), ['Avaa suunnitelma']);
});
