// Calendar pieces that need no server: token domains, the bot button fallback, Google link format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { registerHooks } from 'node:module';
import { signIcsToken, verifyIcsToken, signCardToken, verifyCardToken, signToken, verifyToken } from '../src/token.js';

// The Worker imports the i18n JSON files plainly (wrangler bundles them); let Node load them too.
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.json')) return { format: 'module', source: `export default ${readFileSync(new URL(url), 'utf8')};`, shortCircuit: true };
    return next(url, ctx);
  },
});
const { dateKeyboard } = await import('../src/telegram/bot.js');
const { tFor } = await import('../src/i18n.js');

const SECRET = 'x'.repeat(40);
const plan = { id: 'AbCdEfGhIjKl', state: 'confirmed', body: '{}', confirmed: '{}' };

test('calendar, card and member tokens never verify as each other', async () => {
  const ics = await signIcsToken(SECRET, { planId: plan.id, ver: 1, kind: 'p' });
  const crd = await signCardToken(SECRET, { planId: plan.id, ver: 1 });
  const mem = await signToken(SECRET, { memberId: 'member0001', ver: 1 });
  assert.deepEqual(await verifyIcsToken(SECRET, ics), { planId: plan.id, ver: 1, kind: 'p' });
  for (const [verify, others] of [[verifyIcsToken, [crd, mem]], [verifyCardToken, [ics, mem]], [verifyToken, [ics, crd]]]) {
    for (const o of others) assert.equal(await verify(SECRET, o), null);
  }
  // same payload, swapped prefix: the MAC domain differs
  assert.equal(await verifyIcsToken(SECRET, 'i1.' + crd.slice(3)), null);
  assert.equal(await verifyIcsToken('y'.repeat(40), ics), null, 'other secret');
});

test('bot "Lisää kalenteriin": URL button with an https app URL, file callback otherwise', async () => {
  const t = tFor('fi');
  const env = { TOKEN_SECRET: SECRET, APP_URL: 'https://dates.example.workers.dev' };
  const her = { id: 'member0002', token_ver: 3 };
  const kb = await dateKeyboard(t, env, null, plan, her);
  // via the static landing page; the token is in the fragment (never sent to the server by /cal)
  const m = /^https:\/\/dates\.example\.workers\.dev\/cal#t=(i1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{22})&l=fi$/.exec(kb.inline_keyboard[0][0].url);
  assert.ok(m, kb.inline_keyboard[0][0].url);
  assert.deepEqual(await verifyIcsToken(SECRET, m[1]), { planId: plan.id, ver: 3, kind: 'a' }, "her copy, tied to her token version");
  const local = await dateKeyboard(t, { ...env, APP_URL: 'http://localhost:8787' }, null, plan, her);
  assert.equal(local.inline_keyboard[0][0].callback_data, `ics:${plan.id}`, 'no https URL → send the file');
  const cancelled = await dateKeyboard(t, env, null, { ...plan, state: 'cancelled' }, her);
  assert.equal(cancelled.inline_keyboard.length, 2, 'cancelled: "Poista kalenterista" + Open');
  assert.equal(cancelled.inline_keyboard[0][0].text, 'Poista kalenterista');
  assert.match(cancelled.inline_keyboard[0][0].url, /\/cal#t=i1\./, 'the same calendar file, now a cancellation');
  assert.equal((await dateKeyboard(t, { ...env, APP_URL: 'http://localhost:8787' }, null, { ...plan, state: 'cancelled' }, her)).inline_keyboard.length, 1, 'no https URL: Open only');
});

test('no subscription-calendar scheme links anywhere in the app or the Worker', () => {
  const scheme = 'web' + 'cal'; // split so this test file doesn't match itself
  const bad = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|mjs|html|json|css|md)$/.test(e.name) && readFileSync(p, 'utf8').toLowerCase().includes(scheme)) bad.push(p);
    }
  };
  for (const d of ['src', 'public', 'scripts']) walk(new URL(`../${d}`, import.meta.url).pathname);
  assert.deepEqual(bad, []);
});
