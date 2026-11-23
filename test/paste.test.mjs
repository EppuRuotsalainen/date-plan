// Browser test (Playwright Chromium, phone size) for pasting into a formatted field (Kuvaus):
// the caret ends right after the pasted text, a long URL wraps instead of running past the
// clipped edge, a URL pasted into the link button's "https://" completes the link, and the
// toolbar and "Kirjoita / Esikatsele" keep the selection.
// Runs against `wrangler dev` like the other files. Locally it is skipped if Playwright's
// browser isn't installed (`npx playwright install --only-shell chromium`); in CI it must run.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken } from '../src/token.js';

const BASE = process.env.BASE || 'http://localhost:8787';
const ROOT = new URL('..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n')
  .filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const d1 = (sql) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--command', sql], { cwd: ROOT, stdio: 'ignore' });

// Own pair, like card.test.mjs: not admins and created "last", so the other files still get the
// real pair and its rate limit and plan cap stay untouched. Drafts from earlier runs are removed.
d1(`INSERT OR IGNORE INTO pairs (id, tz, created_at) VALUES ('pairPasteTest', 'Europe/Helsinki', 0);
    INSERT OR IGNORE INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
      ('pasteTestEppu', 'pairPasteTest', 'Eppu', 1, 0, 9100000000000), ('pasteTestSam', 'pairPasteTest', 'Sam', 0, 0, 9100000000001);
    DELETE FROM plans WHERE pair_id = 'pairPasteTest';`);
const TOKEN = await signToken(vars.TOKEN_SECRET, { memberId: 'pasteTestEppu', ver: 1 });

const URL_ = 'https://www.finnkino.fi/event/304567/title/a_really_long_movie_title_for_testing?utm_source=telegram_share';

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
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, locale: 'fi-FI', permissions: ['clipboard-read', 'clipboard-write'] });
  page = await ctx.newPage();
  await page.goto(`${BASE}/#k=${TOKEN}&p=new`);
  await page.locator('.fmt-editor textarea').waitFor();
});
after(() => browser?.close());

const ta = () => page.locator('.fmt-editor textarea');
const state = () => ta().evaluate((el) => ({
  value: el.value, start: el.selectionStart, end: el.selectionEnd, focused: document.activeElement === el,
  overflowX: el.scrollWidth > el.clientWidth, height: el.offsetHeight, overflowY: getComputedStyle(el).overflowY,
  scrollTop: el.scrollTop, scrollMax: el.scrollHeight - el.clientHeight,
}));
/** A real paste (Ctrl+V from the clipboard): the browser fires input with inputType insertFromPaste. */
async function paste(text) {
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press('Control+V');
}
/** Empty the field and put the caret at `at` (default: end of `value`). */
async function setField(value, at = value.length, end = at) {
  await ta().fill(value);
  await ta().evaluate((el, [a, b]) => { el.focus(); el.setSelectionRange(a, b); }, [at, end]);
}

test('plain paste: caret right after the pasted text, a long URL wraps (no sideways overflow)', async (t) => {
  if (skip) return t.skip(skip);
  await setField('Ennen  jälkeen', 6);
  await paste(URL_);
  let s = await state();
  assert.equal(s.value, `Ennen ${URL_} jälkeen`);
  assert.deepEqual([s.start, s.end], [6 + URL_.length, 6 + URL_.length], 'caret after the pasted text');
  assert.equal(s.overflowX, false, 'the URL wraps inside the field');
  await page.keyboard.type('X');
  s = await state();
  assert.equal(s.value, `Ennen ${URL_}X jälkeen`, 'typing continues where the paste ended');
});

test('link button, then paste: the link is complete and typing continues after ")"', async (t) => {
  if (skip) return t.skip(skip);
  await setField('Liput: ');
  await page.locator('.fmt-btn.fmt-a').click();
  let s = await state();
  assert.equal(s.value.slice(s.start, s.end), 'https://', 'the placeholder address is selected');
  assert.ok(s.focused, 'the field keeps the focus');
  await paste(URL_);
  s = await state();
  assert.match(s.value, new RegExp(`^Liput: \\[[^\\]]+\\]\\(${URL_.replace(/[.?/]/g, '\\$&')}\\)$`));
  assert.equal(s.start, s.value.length, 'caret after ")"');
  await page.keyboard.type(' jee');
  assert.ok((await state()).value.endsWith(`${URL_}) jee`), 'typed text is not part of the address');

  // selected text becomes the link text; the pasted URL completes it the same way
  await setField('Kino', 0, 4);
  await page.locator('.fmt-btn.fmt-a').click();
  await paste(URL_);
  s = await state();
  assert.equal(s.value, `[Kino](${URL_})`);
  assert.equal(s.start, s.value.length);
});

test('typing an address (not pasting) keeps the caret inside the link', async (t) => {
  if (skip) return t.skip(skip);
  await setField('');
  await page.locator('.fmt-btn.fmt-a').click();
  await page.keyboard.type('https://a.fi');
  const s = await state();
  assert.ok(s.value.endsWith('(https://a.fi)'), s.value);
  assert.equal(s.value[s.start], ')', 'still before ")"');
});

test('bold after a paste wraps the selection and keeps it selected; Kirjoita / Esikatsele keeps the caret', async (t) => {
  if (skip) return t.skip(skip);
  await setField('');
  await paste('tärkeä asia');
  await ta().evaluate((el) => el.setSelectionRange(0, 6));
  await page.locator('.fmt-btn.fmt-b').click();
  let s = await state();
  assert.equal(s.value, '**tärkeä** asia');
  assert.deepEqual([s.value.slice(s.start, s.end), s.focused], ['tärkeä', true]);

  await ta().evaluate((el) => el.setSelectionRange(11, 11));
  await page.locator('.fmt-editor .seg').getByRole('button', { name: 'Esikatsele' }).click();
  assert.match(await page.locator('.fmt-preview').innerHTML(), /<strong>tärkeä<\/strong>|<b>tärkeä<\/b>/);
  await page.locator('.fmt-editor .seg').getByRole('button', { name: 'Kirjoita' }).click();
  s = await state();
  assert.deepEqual([s.start, s.end, s.focused], [11, 11, true], 'back where it was');
});

test('pasting a long text: the field grows to its cap, then scrolls to keep the caret in view', async (t) => {
  if (skip) return t.skip(skip);
  await setField('');
  await paste(Array.from({ length: 20 }, (_, i) => `Rivi ${i + 1}: ${URL_}`).join('\n'));
  const s = await state();
  assert.ok(s.height <= 242, `capped (${s.height}px)`);
  assert.equal(s.overflowY, 'auto', 'scrollable at the cap');
  assert.equal(s.start, s.value.length);
  // the last line is in view (only the field's bottom padding may be left below it)
  assert.ok(s.scrollMax > 0 && s.scrollTop >= s.scrollMax - 24, `scrolled to the caret (${s.scrollTop}/${s.scrollMax})`);
  assert.equal(s.overflowX, false);
});
