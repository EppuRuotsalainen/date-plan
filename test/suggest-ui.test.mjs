// Browser test (Playwright Chromium, phone size): her own suggestions in the answer form and how
// they show up on my side (answers view + lock-in). Against `wrangler dev`, own pair.
// Locally skipped without Playwright's browser (`npx playwright install --only-shell chromium`).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';
import { todayIn, addDays } from '../public/js/shared/fmt.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--command', sql], { cwd: ROOT, stdio: 'ignore' });
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairSugUi', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('sugUiEppu', 'pairSugUi', 'Eppu', 1, 0, 9300000000000), ('sugUiSam', 'pairSugUi', 'Sam', 0, 0, 9300000000001);
    DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairSugUi');
    DELETE FROM plans WHERE pair_id = 'pairSugUi';`);
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'sugUiEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'sugUiSam', ver: 1 });
const day = (n) => addDays(todayIn('Europe/Helsinki'), n);

async function api(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}
async function publish(body, title = 'Viikonloppu?') {
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title, body });
  await api('POST', `/api/plans/${c.data.plan.id}/publish`, EPPU, {});
  return c.data.plan.id;
}
const poll = () => ({ note: '', answerBy: '', questions: [
  { id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', date: day(3), start: '18:00' }, { id: 's2', date: day(4), start: '12:00' }] },
  { id: 'a1', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Sauna' }] }] });

let browser, page, skip = false;
before(async () => {
  try {
    const { chromium } = await import('playwright');
    browser = await chromium.launch();
  } catch (e) {
    if (process.env.CI) throw e;
    skip = `Playwright's Chromium isn't installed (${e.message.split('\n')[0]})`;
    return;
  }
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fi-FI' })).newPage();
  page.on('pageerror', (e) => { throw e; });
});
after(() => browser?.close());

async function open(token, id) {
  await page.goto('about:blank');
  await page.goto(`${BASE}/#k=${token}&p=${id}`);
}
const stored = async (id) => (await api('GET', `/api/plans/${id}`, EPPU)).data.responses[0]?.answers || {};
const settle = () => page.waitForTimeout(1400); // the answer form autosaves after a short pause

test('her form: up to 3 suggested times (next day each), remove, note; own options; no stray text', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll());
  await open(SAM, id);
  const add = page.getByRole('button', { name: 'Ehdota aika' });
  for (let i = 0; i < 3; i++) await add.click();
  assert.equal(await add.count(), 0, 'no "Ehdota aika" at 3');
  const captions = await page.locator('.sug-item .slot-caption').allTextContents();
  assert.equal(new Set(captions).size, 3, `three different days: ${captions}`);
  await page.locator('.sug-item').nth(1).getByRole('button', { name: 'Poista' }).click();
  assert.equal(await page.locator('.sug-item').count(), 2);
  assert.equal(await add.count(), 1, 'back below the cap');
  await page.locator('#other-t1').fill('käy myös myöhemmin');

  await page.getByRole('button', { name: 'Lisää oma ehdotus' }).click();
  await page.locator('.own-item input').first().fill('Keilailu');
  await page.locator('.own-item summary').click();
  await page.locator('.own-item .details-grid input').first().fill('Tapiola');
  const text = await page.locator('.answer-form').innerText();
  assert.ok(!/\b(undefined|null|false)\b/.test(text), 'no stray "undefined" / "false" in the form');
  await settle();

  const a = await stored(id);
  assert.equal(a.t1.sug.length, 2);
  assert.equal(a.t1.other, 'käy myös myöhemmin');
  assert.deepEqual(a.a1.own.map((o) => [o.label, o.place]), [['Keilailu', 'Tapiola']]);
});

test('a suggested time in the past is flagged and not saved; an empty own option is not saved', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll());
  await open(SAM, id);
  await page.getByRole('button', { name: 'Ehdota aika' }).click();
  const item = page.locator('.sug-item').first();
  await item.locator('input[type="date"]').fill('');
  assert.equal(await item.locator('.slot-caption').innerText(), 'Uusi aika', 'no date yet: "Uusi aika"');
  await item.locator('input[type="date"]').fill(day(-1));
  assert.ok(await item.locator('.sug-past').isVisible(), '"Tämä aika on jo mennyt" shown');
  await page.getByRole('button', { name: 'Lisää oma ehdotus' }).click(); // left empty
  await page.locator('.tri-yes').first().click(); // something real to save
  await settle();
  const a = await stored(id);
  assert.equal(a.t1.sug, undefined, 'the past time is not saved');
  assert.equal(a.a1, undefined, 'the empty option is not saved');
  assert.deepEqual(a.t1.slots, { s1: 'yes' });
});

test('older free text on a choice question: shown with Poista, not editable', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll());
  await api('PUT', `/api/plans/${id}/response`, SAM, { answers: { a1: { other: 'Keilailu tai biljardi' } } });
  await open(SAM, id);
  const legacy = page.locator('.legacy-other');
  assert.match(await legacy.innerText(), /Aiempi ehdotuksesi\s+Keilailu tai biljardi/);
  await legacy.getByRole('button', { name: 'Poista' }).click();
  assert.equal(await page.locator('.legacy-other').count(), 0);
  await settle();
  assert.equal((await stored(id)).a1, undefined);
});

test('my side: her suggestions marked "Sam ehdotti" in the answers and offered in the lock-in', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll());
  await api('POST', `/api/plans/${id}/send`, SAM, { answers: {
    t1: { slots: { s1: 'no', s2: 'maybe' }, sug: [{ id: 'hs1', date: day(6), start: '19:00' }] },
    a1: { own: [{ id: 'ho1', label: 'Keilailu' }] } } });
  await open(EPPU, id);
  await page.locator('.lockin').waitFor();
  assert.equal(await page.locator('.answers .sug-chip', { hasText: 'Sam ehdotti' }).count(), 2, 'time + activity');
  const times = await page.locator('.lockin fieldset').first().locator('.radio-card').allInnerTexts();
  assert.match(times[0], /klo 19\.00\s+Sam ehdotti/, `her time first (no "yes" from her): ${times}`);
  assert.ok(await page.locator('.lockin fieldset').first().locator('input').first().isChecked(), 'and preselected');
  const acts = await page.locator('.lockin fieldset').nth(1).locator('.radio-card').allInnerTexts();
  assert.match(acts[0], /Keilailu\s+Sam ehdotti/);
  assert.ok(!/💡/.test(await page.locator('main').innerText()), 'no emoji in the web UI');
});

// ---------- B: lock-in when she says no ----------
const send = (id, answers) => api('POST', `/api/plans/${id}/send`, SAM, { answers });
const dlg = () => page.locator('dialog[open]');

test('all "no", nothing suggested: no lock-in, "Ehdota toista aikaa" + "Sulje suunnitelma"; her change brings it back', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll(), 'Ei käy?');
  await send(id, { t1: { slots: { s1: 'no', s2: 'no' } } });
  await open(EPPU, id);
  const lockin = page.locator('.lockin');
  await lockin.waitFor();
  assert.match(await lockin.innerText(), /Sam ei päässyt ehdotettuihin aikoihin eikä ehdottanut omaa\./);
  assert.equal(await lockin.locator('input[type="radio"]').count(), 0, 'nothing to pick');
  assert.ok(await lockin.getByRole('button', { name: 'Ehdota toista aikaa' }).isVisible());
  assert.ok(await lockin.getByRole('button', { name: 'Sulje suunnitelma' }).isVisible());

  // she changes her answer before I close it → the lock-in is back
  await send(id, { t1: { slots: { s1: 'no', s2: 'maybe' } } });
  await open(EPPU, id);
  await lockin.waitFor();
  assert.equal(await lockin.locator('input[type="radio"]').count() > 0, true, 'lock-in again');
  // …and her suggestion alone is enough too
  await send(id, { t1: { slots: { s1: 'no', s2: 'no' }, sug: [{ id: 'hs9', date: day(8), start: '17:00' }] } });
  await open(EPPU, id);
  await lockin.waitFor();
  assert.match((await lockin.locator('.radio-card').first().innerText()), /klo 17\.00\s+Sam ehdotti/);
});

test('"Sulje suunnitelma": asks first, then "Ei käynyt" for both of us, under Menneet ja perutut', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll(), 'Suljettava');
  await send(id, { t1: { slots: { s1: 'no', s2: 'no' } } });
  await open(EPPU, id);
  await page.locator('.lockin').getByRole('button', { name: 'Sulje suunnitelma' }).click();
  assert.equal(await dlg().locator('h2').innerText(), 'Suljetaanko suunnitelma?', 'the question without the title in quotes');
  assert.equal(await dlg().locator('.dlg-subject strong').innerText(), 'Suljettava', 'the plan title in bold on its own line');
  assert.match(await dlg().innerText(), /Menneet ja perutut tilalla Ei käynyt\. Viestiä ei lähetetä\./);
  await dlg().getByRole('button', { name: 'Peruuta' }).click();
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.state, 'open', 'cancel keeps it open');
  await page.locator('.lockin').getByRole('button', { name: 'Sulje suunnitelma' }).click();
  await dlg().getByRole('button', { name: 'Sulje suunnitelma' }).click();
  await page.locator('.ended-card').waitFor();
  assert.equal(await page.locator('.plan-head .pill').innerText(), 'Ei käynyt');
  assert.equal(await page.locator('.lockin').count(), 0);

  await open(SAM, id);
  await page.locator('.ended-card').waitFor();
  assert.equal(await page.locator('.plan-head .pill').innerText(), 'Ei käynyt');
  assert.match(await page.locator('.ended-card').innerText(), /Tälle ei löytynyt yhteistä aikaa\./);
  assert.equal(await page.locator('.tri-btn').count(), 0, 'nothing to answer');

  await page.goto('about:blank');
  await page.goto(`${BASE}/#k=${EPPU}`);
  const past = page.locator('section', { has: page.getByRole('heading', { name: 'Menneet ja perutut' }) });
  await past.waitFor();
  assert.match(await past.locator('.plan-row', { hasText: 'Suljettava' }).innerText(), /Ei käynyt/);
});

test('Maybe asks before locking in; "no" times are marked and not preselected', async (t) => {
  if (skip) return t.skip(skip);
  const id = await publish(poll(), 'Ehkä?');
  await send(id, { t1: { slots: { s1: 'no', s2: 'maybe' } } });
  await open(EPPU, id);
  const times = page.locator('.lockin fieldset').first().locator('.radio-card');
  await times.first().waitFor();
  assert.equal(await times.count(), 2);
  assert.ok(await times.nth(0).locator('input').isChecked(), 'the maybe time first and preselected');
  assert.equal(await times.nth(1).locator('.chip-no').count(), 1, 'the no time is marked…');
  assert.equal(await times.nth(1).locator('input').isChecked(), false, '…and not preselected');

  await page.locator('.lockin').getByRole('button', { name: 'Lukitse' }).click();
  assert.equal(await dlg().locator('h2, .dlg-title, #dlg-title').first().innerText(), 'Sam vastasi Ehkä. Lukitaanko silti?');
  await dlg().getByRole('button', { name: 'Peruuta' }).click();
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.state, 'open');

  await times.nth(1).click(); // the "no" time: asks too
  await page.locator('.lockin').getByRole('button', { name: 'Lukitse' }).click();
  assert.match(await dlg().innerText(), /Sam vastasi Ei tähän aikaan\. Lukitaanko silti\?/);
  await dlg().getByRole('button', { name: 'Lukitse' }).click();
  await page.locator('.datecard').waitFor();
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.confirmed.timeId, 's1');
});

test('"Ehdota toista aikaa" opens the same plan as a new draft with the time cleared', async (t) => {
  if (skip) return t.skip(skip);
  const inv = { type: 'invite', autoConfirm: true, note: 'Dune 3', answerBy: '', place: 'Tennari', questions: [
    { id: 'q1', kind: 'time', allowOther: true, options: [{ id: 'mine1', date: day(2), start: '18:00' }],
      replies: [{ id: 'ry', label: 'Joo', tag: 'yes' }, { id: 'rn', label: 'Ei käy', tag: 'no' }] }] };
  const id = await publish(inv, 'Leffaan?');
  await send(id, { q1: { reply: 'rn' } });
  await open(EPPU, id);
  await page.locator('.lockin').getByRole('button', { name: 'Ehdota toista aikaa' }).click();
  await page.locator('.builder').waitFor();
  assert.match(page.url(), /p=new&from=\w+&retime=1/);
  assert.equal(await page.locator('.builder .input-title').inputValue(), 'Leffaan?');
  assert.equal(await page.locator('.builder input[type="date"]').first().inputValue(), '', 'the time is cleared');
  assert.equal(await page.locator('.builder .slot-caption').first().innerText(), '—');
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.state, 'open', 'the original stays as it was');
});

test('closed and expired plans: no "Päivittyy automaattisesti" and no background refresh; "Ei käy" in the plan view', async (t) => {
  if (skip) return t.skip(skip);
  const open1 = await publish(poll(), 'Auki');
  const nofit = await publish(poll(), 'Ei sovi');
  await send(nofit, { t1: { slots: { s1: 'no', s2: 'no' } } });
  const closed = await publish(poll(), 'Kiinni');
  await api('POST', `/api/plans/${closed}/close`, EPPU, {});
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fi-FI' });
  const p = await ctx.newPage();
  await p.clock.install();
  const polls = (id) => { let n = 0; p.on('request', (r) => { if (r.url().includes(`/api/plans/${id}?poll=1`)) n++; }); return () => n; };
  const visit = async (id) => { await p.goto('about:blank'); await p.goto(`${BASE}/#k=${EPPU}&p=${id}`); await p.locator('.creator .answers').waitFor(); };

  await visit(open1);
  const openPolls = polls(open1);
  assert.equal(await p.locator('.answers .live').count(), 1);
  await p.clock.runFor(65000);
  assert.ok(openPolls() >= 2, `an open plan refreshes every 20 s (${openPolls()})`);

  await visit(nofit);
  assert.equal(await p.locator('.plan-head .pill').innerText(), 'Ei käy');

  await visit(closed);
  const closedPolls = polls(closed);
  assert.equal(await p.locator('.answers .live').count(), 0, 'no "Päivittyy automaattisesti"');
  await p.clock.runFor(65000);
  assert.equal(closedPolls(), 0, 'no refresh');
  await ctx.close();
});
