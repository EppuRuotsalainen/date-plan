// Browser test (Playwright Chromium, phone size): reminders in ⚙ Asetukset, the builder's
// Lisäasetukset and the plan view ("Muistutukset" + "Muuta"). Against `wrangler dev`, own pair
// with (fake) Telegram chats; nothing here triggers the cron.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken, hmac } from '../src/token.js';
import { todayIn, addDays } from '../public/js/shared/fmt.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--command', sql], { cwd: ROOT, stdio: 'ignore' });
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairRemUi', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('remUiEppu', 'pairRemUi', 'Eppu', 1, 0, 9500000000000), ('remUiSam', 'pairRemUi', 'Sam', 0, 0, 9500000000001);
    UPDATE members SET tg_chat_id = 7301, tg_dm = 1, reminders = NULL WHERE id = 'remUiEppu';
    UPDATE members SET tg_chat_id = 7302, tg_user_id = 7312, tg_dm = 1, reminders = NULL, lang = NULL WHERE id = 'remUiSam';
    DELETE FROM responses WHERE plan_id IN (SELECT id FROM plans WHERE pair_id = 'pairRemUi');
    DELETE FROM plans WHERE pair_id = 'pairRemUi';`);
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'remUiEppu', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'remUiSam', ver: 1 });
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

test('⚙ Asetukset: reminders on/off and up to 2 default timings, saved for me', async (t) => {
  if (skip) return t.skip(skip);
  await open(EPPU);
  await page.locator('.ov-head .icon-btn').click();
  const box = page.locator('dialog .set-reminders');
  await box.waitFor();
  const chip = (name) => box.getByRole('button', { name });
  assert.equal(await chip('Samana aamuna klo 9').getAttribute('aria-pressed'), 'true', 'default: the same morning at 9');
  assert.equal(await chip('Edellisenä iltana klo 18').getAttribute('aria-pressed'), 'false');
  await chip('Edellisenä iltana klo 18').click();
  assert.equal(await chip('2 h ennen').isDisabled(), true, 'at 2 the others are disabled');
  await chip('Samana aamuna klo 9').click();
  await chip('1 h ennen').click();
  await page.waitForTimeout(400);
  assert.deepEqual((await api('GET', '/api/me', EPPU)).data.me.reminders, { on: true, at: ['eve18', '1h'] });
  await box.locator('label.switch').click(); // tapping the switch, like on a phone
  assert.equal(await box.locator('.set-rem-timing').isVisible(), false, 'timing hidden when off');
  await page.waitForTimeout(400);
  assert.equal((await api('GET', '/api/me', EPPU)).data.me.reminders.on, false);
  await api('PATCH', '/api/me', EPPU, { reminders: { on: true, at: ['morn9'] } });
});

test('builder → Lisäasetukset: a new plan starts from my default timing; "Kenelle" saved in the plan', async (t) => {
  if (skip) return t.skip(skip);
  await api('PATCH', '/api/me', EPPU, { reminders: { on: true, at: ['eve18', '2h'] } });
  await open(EPPU, '&p=new');
  await page.locator('.builder details.adv summary').click();
  const adv = page.locator('.builder details.adv');
  assert.deepEqual(await adv.locator('.pick-chip[aria-pressed="true"]').allInnerTexts(), ['Edellisenä iltana klo 18', '2 h ennen']);
  await page.locator('.builder .input-title').fill('Muistutustesti');
  await adv.getByRole('button', { name: 'Vain minä' }).click();
  await page.waitForTimeout(1600); // autosave
  const plans = (await api('GET', '/api/plans', EPPU)).data.plans;
  const id = plans.find((p) => p.title === 'Muistutustesti').id;
  assert.deepEqual((await api('GET', `/api/plans/${id}`, EPPU)).data.plan.body.reminders, { at: ['eve18', '2h'], who: 'creator' });
  await api('PATCH', '/api/me', EPPU, { reminders: { on: true, at: ['morn9'] } });
});

test('plan view: "Muistutukset" (icon, no emoji), who is reminded, notes; "Muuta" saves timing and who', async (t) => {
  if (skip) return t.skip(skip);
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title: 'Leffaan?', body: { note: '', answerBy: '', reminders: { at: ['eve18', '1h'], who: 'both' },
    questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: day(3), start: '19:00' }] }] } });
  const id = c.data.plan.id;
  await api('POST', `/api/plans/${id}/publish`, EPPU, {});
  await api('POST', `/api/plans/${id}/send`, SAM, { answers: { t1: { slots: { s1: 'yes' } } } });
  await api('POST', `/api/plans/${id}/confirm`, EPPU, { timeId: 's1' });
  await open(EPPU, `&p=${id}`);
  const card = page.locator('.card.reminders');
  await card.waitFor();
  assert.equal(await card.locator('h2 svg').count(), 1, 'an SVG icon on the heading');
  assert.ok(!/⏰/.test(await card.innerText()), 'no emoji in the web UI');
  const items = await card.locator('.rem-item').allInnerTexts();
  assert.equal(items.length, 2);
  assert.match(items[0], /klo 18\.00[\s\S]*Muistutetaan: sinä ja Sam/);
  assert.match(items[1], /klo 18\.00[\s\S]*Muistutetaan: sinä ja Sam/, '1 h before 19.00');

  d1(`UPDATE members SET tg_dm = 0 WHERE id = 'remUiSam'`);
  await open(EPPU, `&p=${id}`);
  await card.waitFor();
  assert.match(await card.innerText(), /Muistutetaan: sinä\n[\s\S]*Sam on keskeyttänyt Telegram-viestit\./);
  d1(`UPDATE members SET tg_dm = 1 WHERE id = 'remUiSam'`);

  await card.getByRole('button', { name: 'Muuta' }).click();
  await card.getByRole('button', { name: 'Edellisenä iltana klo 18' }).click();
  await card.getByRole('button', { name: '2 h ennen' }).click();
  await card.getByRole('button', { name: 'Vain Sam' }).click();
  await card.getByRole('button', { name: 'Tallenna' }).click();
  await card.locator('.rem-list').waitFor();
  const after2 = await card.locator('.rem-item').allInnerTexts();
  assert.equal(after2.length, 2);
  assert.match(after2[0], /klo 17\.00[\s\S]*Muistutetaan: Sam/);
  const r = (await api('GET', `/api/plans/${id}`, EPPU)).data.plan.body.reminders;
  assert.deepEqual([r.at, r.who], [['2h', '1h'], 'answerer']);
});

const inMin = (mins) => {
  const ms = Date.now() + mins * 60e3;
  return { date: todayIn('Europe/Helsinki', ms), start: new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(ms) };
};
async function lockedFor(title, slot, reminders) {
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title, body: { note: '', answerBy: '', reminders, questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', ...slot }] }] } });
  const id = c.data.plan.id;
  await api('POST', `/api/plans/${id}/publish`, EPPU, {});
  await api('POST', `/api/plans/${id}/send`, SAM, { answers: { t1: { slots: { s1: 'yes' } } } });
  await api('POST', `/api/plans/${id}/confirm`, EPPU, { timeId: 's1' });
  return id;
}

test('her "Muistutukset" card under the "Sovittu!" card: line, "Muistuta minua" (on, reversible, shown on my side), reasons, ⚙ Asetukset', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Kahville', { date: day(4), start: '14:00' }, { at: ['morn9'], who: 'both' });
  await open(SAM, `&p=${id}`);
  const card = page.locator('.card.my-reminders');
  await card.waitFor();
  assert.equal(await page.locator('.datecard .rem-line, .datecard [role="switch"]').count(), 0, 'nothing inside the gold card');
  assert.equal(await card.locator('h2 svg').count(), 1, 'bell icon heading');
  assert.match(await card.locator('.rem-line').innerText(), /^Muistutus: \S+ \d+\.\d+\. klo 9\.00$/);
  const sw = card.getByRole('switch', { name: 'Muistuta minua' });
  assert.equal(await sw.isChecked(), true, 'on by default');
  await card.locator('label.switch').click(); // off for this plan
  await page.waitForFunction(() => document.querySelector('.my-reminders .rem-line')?.textContent === 'Ei muistutuksia tästä suunnitelmasta.');
  assert.equal(await sw.isChecked(), false);

  await open(EPPU, `&p=${id}`);
  await page.locator('.card.reminders').waitFor();
  assert.match(await page.locator('.card.reminders').innerText(), /Muistutetaan: sinä\n[\s\S]*Sam on ohittanut tämän muistutuksen\./);

  await open(SAM, `&p=${id}`);
  await card.waitFor();
  await card.locator('label.switch').click(); // back on
  await page.waitForFunction(() => /^Muistutus: /.test(document.querySelector('.my-reminders .rem-line')?.textContent || ''));

  await api('PATCH', '/api/me', SAM, { reminders: { on: false, at: ['morn9'] } });
  await open(SAM, `&p=${id}`);
  await card.waitFor();
  assert.equal(await card.locator('.rem-line').innerText(), 'Ei muistutuksia: olet laittanut muistutukset pois.');
  assert.equal(await card.locator('label.switch').count(), 0, 'no switch when reminders are off anyway');
  const settingsBtn = card.getByRole('button', { name: 'Asetukset' });
  assert.equal(await settingsBtn.locator('svg').count(), 1, 'gear SVG');
  assert.ok(!/⚙/.test(await settingsBtn.innerText()), 'no emoji');
  await settingsBtn.click();
  await page.locator('dialog .set-reminders').waitFor();
  assert.equal(await page.locator('dialog .set-reminders').getByRole('switch').isChecked(), false, 'her general settings');
  await api('PATCH', '/api/me', SAM, { reminders: { on: true, at: ['morn9'] } });
});

test('her card: no "Muistuta minua" switch when no reminder is ahead (just the line)', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Pian alkaa', inMin(30), { at: ['1h'], who: 'both' }); // 1 h before has passed
  await open(SAM, `&p=${id}`);
  const card = page.locator('.card.my-reminders');
  await card.waitFor();
  assert.equal(await card.locator('.rem-line').innerText(), 'Ei tulevia muistutuksia.');
  assert.equal(await card.locator('label.switch').count(), 0);
});

test('styling: place lines never hyphenate (titles do); the in-page back arrow only outside the Mini App', async (t) => {
  if (skip) return t.skip(skip);
  const c = await api('POST', '/api/plans', EPPU, { lang: 'fi', title: 'Elokuvateatterikäynti', body: { note: '', answerBy: '', place: 'Kino Tennispalatsi, Salomonkatu 15',
    questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: day(5), start: '18:00' }] }] } });
  const id = c.data.plan.id;
  await api('POST', `/api/plans/${id}/publish`, EPPU, {});
  await api('POST', `/api/plans/${id}/send`, SAM, { answers: { t1: { slots: { s1: 'yes' } } } });
  await api('POST', `/api/plans/${id}/confirm`, EPPU, { timeId: 's1' });
  await open(SAM, `&p=${id}`);
  await page.locator('.datecard').waitFor();
  const style = (sel) => page.locator(sel).first().evaluate((el) => { const s = getComputedStyle(el); return [s.hyphens, s.overflowWrap]; });
  assert.deepEqual(await style('.datecard .dc-line'), ['none', 'break-word'], 'place: wrap at spaces, no hyphens');
  assert.equal((await style('.datecard .dc-what'))[0], 'auto', 'the title keeps hyphenation');
  const back = page.locator('.topbar .nav-back');
  assert.equal(await back.isVisible(), true, 'browser: the in-page arrow');
  await page.evaluate(() => { document.documentElement.dataset.tg = ''; }); // what the Mini App boot sets
  assert.equal(await back.isVisible(), false, "Mini App: Telegram's BackButton instead");
});

test('⚙ Asetukset opens over the page (heading focused, no outline); closing keeps the page and the scroll', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Pitkä päivä', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  await page.setViewportSize({ width: 390, height: 480 });
  await open(SAM, `&p=${id}`);
  await page.locator('.card.my-reminders').waitFor();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const url = page.url(), y = await page.evaluate(() => scrollY);
  assert.ok(y > 0, 'scrolled');
  await page.locator('.my-reminders').getByRole('button', { name: 'Asetukset' }).click();
  await page.locator('dialog[open] .set-reminders').waitFor();
  assert.equal(await page.evaluate(() => document.activeElement?.id), 'dlg-title', 'the heading has the focus');
  assert.equal(await page.locator('#dlg-title').evaluate((el) => getComputedStyle(el).outlineStyle), 'none');
  await page.locator('dialog[open]').getByRole('button', { name: 'Sulje' }).click();
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(page.url(), url, 'same page');
  assert.equal(await page.evaluate(() => scrollY), y, 'same scroll position');
  assert.equal(await page.locator('.card.my-reminders').count(), 1);
  await page.setViewportSize({ width: 390, height: 844 });
});

/** Signed Telegram initData for Sam (the test bot token). */
async function signedInitData() {
  const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  const params = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAHtest', user: JSON.stringify({ id: 7312, first_name: 'Sam' }) });
  params.set('hash', hex(await hmac(await hmac('WebAppData', '123456:fake-test-token'), [...params].map(([k, v]) => `${k}=${v}`).sort().join('\n'))));
  return params.toString();
}

/**
 * A browser context with a stand-in for telegram-web-app.js: signed initData for Sam, and a back
 * button the test can press. script: 'now' (default), a delay in ms, 'fail' (network error) or 'hang'.
 */
async function miniApp({ script = 'now' } = {}) {
  const params = new URLSearchParams(await signedInitData());
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'fi-FI', timezoneId: 'Europe/Helsinki' });
  await ctx.route('https://telegram.org/js/telegram-web-app.js', async (route) => {
    if (script === 'fail') return route.abort();
    if (script === 'hang') return; // never answered
    if (typeof script === 'number') await new Promise((r) => setTimeout(r, script));
    return route.fulfill({ contentType: 'text/javascript', body: `
    window.Telegram = { WebApp: { initData: ${JSON.stringify(params.toString())}, initDataUnsafe: {}, colorScheme: 'light', platform: 'ios',
      isVersionAtLeast: () => true, setHeaderColor() {}, setBackgroundColor() {}, setBottomBarColor() {}, onEvent() {}, ready() {}, expand() {},
      openLink() {}, openTelegramLink() {},
      BackButton: { isVisible: false, cb: null, show() { this.isVisible = true; }, hide() { this.isVisible = false; }, onClick(cb) { this.cb = cb; } } } };` });
  });
  const p = await ctx.newPage();
  p.on('pageerror', (e) => { throw e; });
  return { ctx, p };
}

test('Mini App: ⚙ over the plan; Telegram\'s back button closes it first; a language change stays on the plan', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Mini App -testi', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  const { ctx, p } = await miniApp();
  const back = () => p.evaluate(() => window.Telegram.WebApp.BackButton.cb());
  const backVisible = () => p.evaluate(() => window.Telegram.WebApp.BackButton.isVisible);
  await p.goto(`${BASE}/?tg=1&p=${id}`);
  const card = p.locator('.card.my-reminders');
  await card.waitFor();
  assert.equal(await backVisible(), true);
  assert.equal(await p.locator('.nav-back').isVisible(), false, 'no in-page arrow');

  await card.getByRole('button', { name: 'Asetukset' }).click();
  await p.locator('dialog[open]').waitFor();
  await back(); // Telegram's back: closes the sheet first
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await card.isVisible(), true, 'still on the plan');

  await card.evaluate((el) => { el.dataset.old = '1'; });
  await card.getByRole('button', { name: 'Asetukset' }).click();
  await p.locator('dialog[open]').getByRole('button', { name: 'English' }).click();
  await p.locator('.card.my-reminders:not([data-old])').waitFor(); // re-rendered: the same plan, not the overview
  assert.equal(await p.evaluate(() => document.documentElement.lang), 'en');
  assert.match(p.url(), new RegExp(`p=${id}`));
  await api('PATCH', '/api/me', SAM, { lang: null });

  await back(); // no sheet open: back to the overview
  await p.locator('.plan-row').first().waitFor();
  assert.equal(await backVisible(), false);
  await p.locator('.ov-head .icon-btn').click(); // ⚙ on the overview: the back button appears to close it
  await p.locator('dialog[open]').waitFor();
  assert.equal(await backVisible(), true);
  await back();
  await p.waitForFunction(() => !document.querySelector('dialog[open]') && !window.Telegram.WebApp.BackButton.isVisible); // (the close event comes a moment later)
  await ctx.close();
});

test('hyphenation: only words of 8+ letters, 4+ on each side; headings balance their lines', async (t) => {
  if (skip) return t.skip(skip);
  await open(EPPU);
  await page.locator('.plan-row').first().waitFor();
  const css = await page.evaluate(() => {
    const b = getComputedStyle(document.body), h = getComputedStyle(document.querySelector('h1'));
    return { limit: b.hyphenateLimitChars, wrap: h.textWrapStyle || h.textWrap };
  });
  assert.equal(css.limit, '8 4 4');
  assert.match(css.wrap, /balance/);
});

test('Mini App with s=settings (a reminder\'s "Muistutusasetukset", /asetukset): the plan, ⚙ open over it at the reminders', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Asetuksiin', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  const { ctx, p } = await miniApp();
  await p.setViewportSize({ width: 390, height: 600 });
  await p.goto(`${BASE}/?tg=1&p=${id}&s=settings`);
  const rem = p.locator('dialog[open] .set-reminders');
  await rem.waitFor();
  const inView = await rem.evaluate((el) => { const r = el.getBoundingClientRect(), d = el.closest('dialog').getBoundingClientRect(); return r.top >= d.top - 1 && r.top < d.bottom; });
  assert.ok(inView, 'scrolled to the reminders');
  assert.equal(await p.locator('.card.my-reminders').count(), 1, 'the plan underneath');
  await p.locator('dialog[open]').getByRole('button', { name: 'Sulje' }).click();
  await p.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await p.locator('.card.my-reminders').isVisible(), true, 'still on the plan');
  await ctx.close();
});

test('deep link: a plan opened straight from a Telegram button (or a plan link), ⚙ closed by Sulje or Telegram\'s back → the same plan, same scroll', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Suoraan napista', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  const { ctx, p } = await miniApp();
  await p.setViewportSize({ width: 390, height: 480 });
  await p.goto(`${BASE}/?tg=1&p=${id}`); // the Mini App started with the plan, never via the overview
  const card = p.locator('.card.my-reminders');
  await card.waitFor();
  const roundTrip = async (close, label) => {
    await p.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const y = await p.evaluate(() => scrollY);
    await card.getByRole('button', { name: 'Asetukset' }).click();
    await p.locator('dialog[open]').waitFor();
    await close();
    await p.waitForFunction(() => !document.querySelector('dialog[open]'));
    await card.waitFor();
    assert.equal(await p.locator('.plan-row').count(), 0, `${label}: not the overview`);
    assert.equal(await p.evaluate(() => scrollY), y, `${label}: same scroll`);
  };
  await roundTrip(() => p.locator('dialog[open]').getByRole('button', { name: 'Sulje' }).click(), 'Sulje');
  await roundTrip(() => p.evaluate(() => window.Telegram.WebApp.BackButton.cb()), "Telegram's back");
  // even if the URL has lost the plan meanwhile, closing returns to the view that was open
  await card.getByRole('button', { name: 'Asetukset' }).click();
  await p.locator('dialog[open]').waitFor();
  await p.evaluate(() => history.replaceState(null, '', location.pathname + '?tg=1'));
  await p.evaluate(() => window.Telegram.WebApp.BackButton.cb());
  await p.waitForURL(new RegExp(`p=${id}`)); // restored right after the close event
  await card.waitFor();
  assert.equal(await p.locator('.plan-row').count(), 0, 'not the overview');
  await ctx.close();

  // the browser, opened from a plan link
  await page.setViewportSize({ width: 390, height: 480 });
  await open(SAM, `&p=${id}`);
  await page.locator('.card.my-reminders').waitFor();
  await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
  const y = await page.evaluate(() => scrollY);
  await page.locator('.my-reminders').getByRole('button', { name: 'Asetukset' }).click();
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog[open]'));
  assert.equal(await page.locator('.card.my-reminders').count(), 1);
  assert.equal(await page.evaluate(() => scrollY), y);
  await page.setViewportSize({ width: 390, height: 844 });
});

// Telegram opens the Mini App with the launch data in the URL: #tgWebAppData=…&tgWebAppPlatform=…
const launchHash = async () => '#' + new URLSearchParams({ tgWebAppData: await signedInitData(), tgWebAppVersion: '8.0', tgWebAppPlatform: 'ios',
  tgWebAppThemeParams: JSON.stringify({ bg_color: '#1c1c1d', text_color: '#ffffff' }) }).toString();

test('Mini App start: from the URL\'s launch data, without waiting for Telegram\'s script (it attaches when it arrives)', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Nopea alku', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  const { ctx, p } = await miniApp({ script: 2500 }); // Telegram's script takes 2.5 s
  const t0 = Date.now();
  await p.goto(`${BASE}/?tg=1&p=${id}${await launchHash()}`);
  await p.locator('.card.my-reminders').waitFor();
  const shown = Date.now() - t0;
  assert.ok(shown < 2500, `the plan showed before the script arrived (${shown} ms)`);
  assert.equal(await p.evaluate(() => !!window.Telegram), false, 'script not there yet');
  assert.equal(await p.evaluate(() => document.documentElement.dataset.theme), 'dark', 'theme from the launch data');
  assert.equal(await p.evaluate(() => location.hash.includes('tgWebAppData')), false, 'URL cleaned');
  assert.match(await p.evaluate(() => sessionStorage.getItem('__telegram__initParams')), /tgWebAppData/, 'kept where the script reads it');
  await p.waitForFunction(() => window.Telegram?.WebApp?.BackButton.isVisible, null, { timeout: 5000 }); // attached once it arrived
  assert.equal(await p.locator('.nav-back').isVisible(), false);
  await ctx.close();
});

test('Mini App start: Telegram\'s script fails or never answers → the app still works, with its own back arrow', async (t) => {
  if (skip) return t.skip(skip);
  const id = await lockedFor('Ilman skriptiä', { date: day(6), start: '12:00' }, { at: ['morn9'], who: 'both' });
  for (const script of ['fail', 'hang']) {
    const { ctx, p } = await miniApp({ script });
    await p.goto(`${BASE}/?tg=1&p=${id}${await launchHash()}`);
    await p.locator('.card.my-reminders').waitFor({ timeout: 3000 }); // signed in from the URL, no script needed
    await p.waitForFunction(() => !('tg' in document.documentElement.dataset), null, { timeout: 6000 }); // after the 4 s limit at most
    assert.equal(await p.locator('.nav-back').isVisible(), true, `${script}: the in-page back arrow is back`);
    await ctx.close();
  }
});
