// Reminders end to end: the 2-minute cron against `wrangler dev` + the mock Telegram API.
// Own pair with (fake) Telegram chats 7201 (Eppu, fi) and 7202 (Sam, en). The cron runs on the
// real clock, so plans start ~55 min from now with "1 h before" (due a few minutes ago), and the
// lock-in is moved back in time where a test needs it ("locked in earlier").
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';
import { todayIn } from '../public/js/shared/fmt.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const MOCK = process.env.MOCK || 'http://127.0.0.1:8789';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => {
  const out = execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--json', '--command', sql], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  return JSON.parse(out.slice(out.indexOf('[')))[0].results;
};
const cleanup = `DELETE FROM reminder_log WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairRemTest');
  DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairRemTest');
  DELETE FROM plans WHERE pair_id = 'pairRemTest';`;
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairRemTest', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('remTestEppu', 'pairRemTest', 'Eppu', 1, 0, 9400000000000), ('remTestSam', 'pairRemTest', 'Sam', 0, 0, 9400000000001);
    UPDATE members SET tg_chat_id = 7201, tg_dm = 1, lang = 'fi', reminders = NULL WHERE id = 'remTestEppu';
    UPDATE members SET tg_chat_id = 7202, tg_dm = 1, lang = 'en', reminders = NULL WHERE id = 'remTestSam';
    ${cleanup}
    DELETE FROM members WHERE pair_id = 'pairRemTest' AND id NOT IN ('remTestEppu', 'remTestSam');`);
after(() => d1(cleanup)); // no due reminders left for later test files' cron runs
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'remTestEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'remTestSam', ver: 1 });

async function call(method, path, { token, body } = {}) {
  const h = { 'cf-connecting-ip': '198.51.100.10' };
  if (token) h.authorization = 'Bearer ' + token;
  if (body !== undefined) h['content-type'] = 'application/json';
  const r = await fetch(BASE + path, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
const tz = 'Europe/Helsinki';
/** date + start (Helsinki) `mins` from now */
const inMin = (mins) => {
  const ms = Date.now() + mins * 60e3;
  return { date: todayIn(tz, ms), start: new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms) };
};
const reset = () => fetch(MOCK + '/__reset', { method: 'POST' });
/** Run the 2-minute cron and wait until it's done: the mock Telegram API got no new call for 1 s (at most 8 s). */
const cron = async () => {
  await fetch(BASE + '/__scheduled?cron=' + encodeURIComponent('*/2 * * * *'));
  const t0 = Date.now();
  let last = -1, since = t0;
  while (Date.now() - t0 < 8000) {
    await new Promise((r) => setTimeout(r, 250));
    const n = (await (await fetch(MOCK + '/__calls')).json()).length;
    if (n !== last) { last = n; since = Date.now(); } else if (Date.now() - since >= 1000 && Date.now() - t0 >= 1200) break;
  }
};
const sent = async (chat) => (await (await fetch(MOCK + '/__calls')).json()).filter((c) => c.method === 'sendMessage' && String(c.body.chat_id) === String(chat));
const earlier = (id, ms = 2 * 3600e3) => d1(`UPDATE plans SET confirmed_at = confirmed_at - ${ms} WHERE id = '${id}'`); // "locked in earlier"

/** A plan starting `mins` from now, answered and locked in (time s1, activity o1). */
async function lockedIn({ mins = 55, reminders = { at: ['1h'], who: 'both' }, title = 'Leffaan?', lockEarlier = true } = {}) {
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title, body: { note: '', answerBy: '', place: 'Kino Tennispalatsi', link: 'https://www.finnkino.fi/x', reminders,
    questions: [{ id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', ...inMin(mins) }] },
      { id: 'a1', kind: 'choice', role: 'activity', options: [{ id: 'o1', label: 'Dune 3' }] }] } } });
  assert.equal(c.status, 201, JSON.stringify(c.data));
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  await call('POST', `/api/plans/${id}/send`, { token: SAM, body: { answers: { t1: { slots: { s1: 'yes' } } } } });
  const k = await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', activityId: 'o1' } });
  assert.equal(k.status, 200, JSON.stringify(k.data));
  if (lockEarlier) earlier(id);
  return id;
}

test('due reminder: both get it once, each in their own language, with activity, place, link and Avaa', async () => {
  const id = await lockedIn();
  await reset();
  await cron();
  const [fi] = await sent(7201), [en] = await sent(7202);
  assert.match(fi.body.text, /^⏰ 1 tunnin päästä: <b>Leffaan\?<\/b>\n🗓 klo \d{1,2}\.\d{2}\nTekeminen: Dune 3\n📍 Kino Tennispalatsi\n🔗 https:\/\/www\.finnkino\.fi\/x$/);
  assert.match(en.body.text, /^⏰ In 1 hour: <b>Leffaan\?<\/b>\n🗓 \d{2}:\d{2}\n/);
  assert.equal(fi.body.parse_mode, 'HTML');
  assert.equal(fi.body.reply_markup.inline_keyboard[0][0].text, 'Avaa suunnitelma');
  assert.ok(fi.body.reply_markup.inline_keyboard[0][0].web_app.url.endsWith(`/?tg=1&p=${id}`));
  const set = fi.body.reply_markup.inline_keyboard[1][0];
  assert.equal(set.text, 'Muistutusasetukset');
  assert.ok(set.web_app.url.endsWith(`/?tg=1&p=${id}&s=settings`), 'the Mini App, ⚙ open at the reminders');
  assert.deepEqual(en.body.reply_markup.inline_keyboard.map((r) => r[0].text), ['Open plan', 'Reminder settings']);

  await reset();
  await cron();
  await cron();
  assert.equal((await sent(7201)).length + (await sent(7202)).length, 0, 'never twice');

  const v = (await call('GET', `/api/plans/${id}`, { token: EPPU })).data.reminders;
  assert.deepEqual(v.items.map((it) => [it.kind, it.skip, it.to, it.done]), [['1h', null, ['remTestEppu', 'remTestSam'], { remTestEppu: 'sent', remTestSam: 'sent' }]]);
  assert.equal((await call('GET', `/api/plans/${id}`, { token: SAM })).data.reminders, undefined, 'only on my plan view');
});

test('who and the member\'s own settings: only me; her "off" wins; /stop wins', async () => {
  const onlyMe = await lockedIn({ reminders: { at: ['1h'], who: 'creator' }, title: 'Vain minä' });
  await reset();
  await cron();
  assert.equal((await sent(7201)).length, 1);
  assert.equal((await sent(7202)).length, 0);

  assert.equal((await call('PATCH', '/api/me', { token: SAM, body: { reminders: { on: false, at: ['eve18'] } } })).status, 200);
  const herOff = await lockedIn({ reminders: { at: ['1h'], who: 'answerer' }, title: 'Hänen pois' });
  await reset();
  await cron();
  assert.equal((await sent(7202)).length, 0, 'her own "off" wins over the plan');
  const v = (await call('GET', `/api/plans/${herOff}`, { token: EPPU })).data.reminders;
  assert.deepEqual(v.items[0].to, []);
  assert.deepEqual(v.members.find((m) => m.id === 'remTestSam'), { id: 'remTestSam', included: true, state: 'off' });
  await call('PATCH', '/api/me', { token: SAM, body: { reminders: { on: true, at: ['eve18'] } } });

  d1(`UPDATE members SET tg_dm = 0 WHERE id = 'remTestSam'`);
  await lockedIn({ title: 'Tauolla' });
  await reset();
  await cron();
  assert.equal((await sent(7202)).length, 0, '/stop');
  assert.equal((await sent(7201)).length, 1);
  d1(`UPDATE members SET tg_dm = 1 WHERE id = 'remTestSam'`);
  assert.ok(onlyMe);
});

test('never late: locked in after the moment → not sent; more than 20 min late → "missed", not sent', async () => {
  const justNow = await lockedIn({ lockEarlier: false, title: 'Juuri lukittu' }); // 1 h before = 5 min ago, before the lock-in
  await reset();
  await cron();
  assert.equal((await sent(7201)).length, 0);
  assert.equal((await call('GET', `/api/plans/${justNow}`, { token: EPPU })).data.reminders.items[0].skip, 'passed');

  const late = await lockedIn({ mins: 30, title: 'Myöhässä' }); // 1 h before = 30 min ago
  await reset();
  await cron();
  assert.equal((await sent(7201)).length, 0);
  const v = (await call('GET', `/api/plans/${late}`, { token: EPPU })).data.reminders;
  assert.deepEqual(v.items[0].done, { remTestEppu: 'missed', remTestSam: 'missed' });
});

test('reschedule recalculates (a fresh set for the new time); cancel removes', async () => {
  const id = await lockedIn({ title: 'Siirto' });
  await reset();
  await cron();
  assert.equal((await sent(7201)).length, 1);
  // move it 5 min: the new time's "1 h before" has passed at reschedule time → not sent…
  await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 's1', activityId: 'o1' } });
  d1(`UPDATE plans SET confirmed = json_set(confirmed, '$.start', '${inMin(50).start}'), confirmed_start = confirmed_start - 300000 WHERE id = '${id}'`);
  await reset();
  await cron();
  assert.equal((await sent(7201)).length, 0, 'the moment had passed when it was moved');
  // …had it been moved earlier, the new time gets its own reminder (new lock-in, new set)
  earlier(id);
  await cron();
  assert.equal((await sent(7201)).length, 1);

  const c = await lockedIn({ title: 'Peruttu' });
  assert.equal((await call('POST', `/api/plans/${c}/cancel`, { token: EPPU, body: {} })).status, 200);
  await reset();
  await cron();
  assert.equal((await sent(7201)).filter((x) => x.body.text.includes('Peruttu')).length, 0, 'cancelled: none');
});

test('her suggested time locked in: reminded like mine', async () => {
  const c = await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Hänen aikansa', body: { note: '', answerBy: '', reminders: { at: ['1h'], who: 'both' },
    questions: [{ id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', ...inMin(24 * 60) }] }] } } });
  const id = c.data.plan.id;
  await call('POST', `/api/plans/${id}/publish`, { token: EPPU, body: {} });
  await call('POST', `/api/plans/${id}/send`, { token: SAM, body: { answers: { t1: { slots: { s1: 'no' }, sug: [{ id: 'hs1', ...inMin(55) }] } } } });
  assert.equal((await call('POST', `/api/plans/${id}/confirm`, { token: EPPU, body: { timeId: 'hs1' } })).status, 200);
  earlier(id);
  await reset();
  await cron();
  assert.match((await sent(7202))[0].body.text, /^⏰ In 1 hour: <b>Hänen aikansa<\/b>\n🗓 \d{2}:\d{2}$/);
});

test('"Muuta" on a locked-in plan: creator only, validated; applies from now on, sent ones stay sent', async () => {
  const id = await lockedIn({ title: 'Muutettava' });
  await reset();
  await cron(); // "1 h before" sent
  const put = (token, body) => call('PUT', `/api/plans/${id}/reminders`, { token, body });
  assert.equal((await put(SAM, { at: ['2h'], who: 'both' })).status, 403);
  for (const bad of [{ at: ['eve18', 'morn9', '2h'], who: 'both' }, { at: ['3h'], who: 'both' }, { at: ['1h', '1h'], who: 'both' }, { at: ['1h'], who: 'everyone' }, { at: 'eve18', who: 'both' }]) {
    assert.equal((await put(EPPU, bad)).status, 400, JSON.stringify(bad));
  }
  const r = await put(EPPU, { at: ['2h', '1h'], who: 'creator' });
  assert.equal(r.status, 200);
  const items = r.data.reminders.items;
  assert.deepEqual(items.map((it) => it.kind), ['2h', '1h']);
  assert.equal(items[0].skip, 'passed', '2 h before had passed when it was added: never sent late');
  assert.deepEqual(items[0].done, {});
  assert.deepEqual(items[1].done, { remTestEppu: 'sent', remTestSam: 'sent' }, 'sent stays sent (and shows as sent)');
  await reset();
  await cron();
  assert.equal((await sent(7201)).length + (await sent(7202)).length, 0);

  const open = (await call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'Auki', body: { note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', ...inMin(600) }] }] } } })).data.plan.id;
  assert.equal((await call('PUT', `/api/plans/${open}/reminders`, { token: EPPU, body: { at: ['1h'], who: 'both' } })).status, 409, 'locked-in plans only');
});

test('settings and the builder: validated reminder settings', async () => {
  assert.deepEqual((await call('GET', '/api/me', { token: EPPU })).data.me.reminders, { on: true, at: ['morn9'] }, 'default: the same morning at 9');
  for (const bad of [{ on: 'yes', at: [] }, { on: true, at: ['eve18', 'morn9', '1h'] }, { on: true }, 'off']) {
    assert.equal((await call('PATCH', '/api/me', { token: EPPU, body: { reminders: bad } })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await call('PATCH', '/api/me', { token: EPPU, body: { reminders: { on: true, at: ['1h', 'morn9'] } } })).status, 200);
  assert.deepEqual((await call('GET', '/api/me', { token: EPPU })).data.me.reminders, { on: true, at: ['morn9', '1h'] });
  await call('PATCH', '/api/me', { token: EPPU, body: { reminders: { on: true, at: ['morn9'] } } });
  const p = (reminders) => call('POST', '/api/plans', { token: EPPU, body: { lang: 'fi', title: 'x', body: { note: '', answerBy: '', reminders, questions: [] } } });
  assert.equal((await p({ at: ['eve18', '2h', '1h'], who: 'both' })).status, 400);
  assert.deepEqual((await p({ at: ['1h', 'eve18'], who: 'answerer' })).data.plan.body.reminders, { at: ['eve18', '1h'], who: 'answerer' });
});

test('"Ei muistutusta minulle": her own, this plan only, reversible; the cron and my plan view respect it', async () => {
  const id = await lockedIn({ title: 'Ohitettu' });
  const me = (await call('GET', `/api/plans/${id}`, { token: SAM })).data.myReminders;
  assert.equal(me.state, 'ok');
  assert.equal(me.canToggle, false, 'its only reminder is due right now, none ahead: no switch on her card (the API still takes it)');
  assert.equal((await call('PUT', `/api/plans/${id}/remind-me`, { token: EPPU, body: { off: true } })).status, 403, 'the answering member only');
  assert.equal((await call('PUT', `/api/plans/${id}/remind-me`, { token: SAM, body: { off: 'yes' } })).status, 400);
  const r = await call('PUT', `/api/plans/${id}/remind-me`, { token: SAM, body: { off: true } });
  assert.deepEqual([r.status, r.data.myReminders.state, r.data.myReminders.upcoming], [200, 'opted_out', []]);
  const mine = (await call('GET', `/api/plans/${id}`, { token: EPPU })).data.reminders;
  assert.equal(mine.members.find((m) => m.id === 'remTestSam').state, 'opted_out');
  assert.deepEqual(mine.items[0].to, ['remTestEppu']);
  await reset();
  await cron();
  assert.equal((await sent(7202)).length, 0, 'skipped for her');
  assert.equal((await sent(7201)).length, 1, 'I still get mine');

  // reversible: a plan of hers back on gets its reminder
  const id2 = await lockedIn({ title: 'Takaisin' });
  await call('PUT', `/api/plans/${id2}/remind-me`, { token: SAM, body: { off: true } });
  await call('PUT', `/api/plans/${id2}/remind-me`, { token: SAM, body: { off: false } });
  await reset();
  await cron();
  assert.equal((await sent(7202)).length, 1);
});
