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
