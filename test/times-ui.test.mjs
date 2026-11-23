// Browser test (Playwright Chromium, phone size): every time editor (builder, her suggestions, the
// reschedule form) moves the end with the start and blocks saving while the end is before the start.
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
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairTimeUi', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('timeUiEppu', 'pairTimeUi', 'Eppu', 1, 0, 9600000000000), ('timeUiSam', 'pairTimeUi', 'Sam', 0, 0, 9600000000001);
    DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairTimeUi');
    DELETE FROM plans WHERE pair_id = 'pairTimeUi';`);
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'timeUiEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'timeUiSam', ver: 1 });
const day = (n) => addDays(todayIn('Europe/Helsinki'), n);
async function api(method, path, token, body) {
  const r = await fetch(BASE + path, { method, headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' }, body: body && JSON.stringify(body) });
  return { status: r.status, data: await r.json().catch(() => null) };
}

let browser, page, skip = false;
before(async () => {
  try { const { chromium } = await import('playwright'); browser = await chromium.launch(); } catch (e) {
    if (process.env.CI) throw e;
    skip = `Playwright's Chromium isn't installed (${e.message.split('\n')[0]})`;
    return;
  }
  page = await (await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fi-FI', timezoneId: 'Europe/Helsinki' })).newPage();
  page.on('pageerror', (e) => { throw e; });
});
after(() => browser?.close());
const open = async (token, params = '') => { await page.goto('about:blank'); await page.goto(`${BASE}/#k=${token}${params}`); };
/** start / end inputs and the warning inside one editor */
const editor = (root) => ({
  start: root.locator('input[type="time"]').nth(0), end: root.locator('input[type="time"]').nth(1),
  warn: root.locator('.time-warn'),
});

test('builder: the end follows the start; end before start → "Päättyy ennen alkua", Tallenna disabled, nothing saved', async (t) => {
  if (skip) return t.skip(skip);
  await open(EPPU, '&p=new');
  await page.locator('.builder .input-title').fill('Aikatesti');
  const e = editor(page.locator('.builder .b-q').first());
  await e.start.fill('17:40');
  await e.end.fill('18:30');
  await e.start.fill('18:10');
  assert.equal(await e.end.inputValue(), '19:00', 'same 50 minutes');
  assert.equal(await e.warn.isVisible(), false);
  await page.waitForTimeout(1500); // autosave
  const id = (await api('GET', '/api/plans', EPPU)).data.plans.find((p) => p.title === 'Aikatesti').id;

  await e.end.fill('18:10');
  assert.equal(await e.warn.innerText(), 'Päättyy ennen alkua');
  assert.equal(await e.end.getAttribute('aria-invalid'), 'true');
  const save = page.getByRole('button', { name: 'Tallenna' });
  assert.equal(await save.isDisabled(), true);
  await page.waitForTimeout(1500);
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.body.questions[0].options[0].end, '19:00', 'the bad end was never saved');

  await e.end.fill('18:40');
  assert.equal(await e.warn.isVisible(), false);
  assert.equal(await save.isDisabled(), false);
  await page.waitForTimeout(1500);
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.body.questions[0].options[0].end, '18:40');
});

test('her suggested time: the end follows; end before start → warning, Lähetä disabled, not saved', async (t) => {
  if (skip) return t.skip(skip);
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title: 'Ehdota', body: { note: '', answerBy: '',
    questions: [{ id: 't1', kind: 'time', allowOther: true, options: [{ id: 's1', date: day(3), start: '18:00' }] }] } });
  const id = c.data.plan.id;
  await api('POST', `/api/plans/${id}/publish`, EPPU, {});
  await open(SAM, `&p=${id}`);
  await page.locator('.tri-no').first().click();
  await page.getByRole('button', { name: 'Ehdota aika' }).click();
  const e = editor(page.locator('.sug-item').first());
  await e.end.fill('20:00');
  await e.start.fill('19:00');
  assert.equal(await e.end.inputValue(), '21:00', 'shifted with the start (18.00 → 19.00)');
  await e.end.fill('18:30');
  assert.equal(await e.warn.isVisible(), true);
  assert.equal(await page.locator('.send-btn').isDisabled(), true);
  await page.waitForTimeout(1500);
  assert.equal((await api('GET', `/api/plans/${id}`, EPPU)).data.responses[0].answers.t1?.sug, undefined, 'not saved');
  await e.end.fill('21:30');
  assert.equal(await page.locator('.send-btn').isDisabled(), false);
});

test('reschedule form: the end follows the start; end before start → warning and the save button disabled', async (t) => {
  if (skip) return t.skip(skip);
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title: 'Siirrettävä', body: { type: 'invite', autoConfirm: false, note: '', answerBy: '',
    questions: [{ id: 'q1', kind: 'time', options: [{ id: 'm1', date: day(4), start: '17:40', end: '18:30' }], replies: [{ id: 'ry', label: 'Joo', tag: 'yes' }, { id: 'rn', label: 'Ei', tag: 'no' }] }] } });
  const id = c.data.plan.id;
  await api('POST', `/api/plans/${id}/publish`, EPPU, {});
  await api('POST', `/api/plans/${id}/send`, SAM, { answers: { q1: { reply: 'ry' } } });
  await api('POST', `/api/plans/${id}/confirm`, EPPU, { timeId: 'm1' });
  await open(EPPU, `&p=${id}`);
  await page.locator('.dc-actions button', { hasText: 'Vaihda aikaa' }).click();
  await page.locator('#lock-start').fill('18:31');
  assert.equal(await page.locator('#lock-end').inputValue(), '19:21', 'the end followed (same 50 minutes)');
  await page.locator('#lock-end').fill('18:30');
  assert.equal(await page.locator('.lockin .time-warn').innerText(), 'Päättyy ennen alkua');
  const save = page.locator('.lockin-actions .btn.primary');
  assert.equal(await save.isDisabled(), true, 'the "klo 18.31–18.30" save is blocked');
  await page.locator('#lock-end').fill('19:30');
  assert.equal(await save.isDisabled(), false);
});
