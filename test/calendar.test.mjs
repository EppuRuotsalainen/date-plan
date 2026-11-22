// Calendar pieces that need no server: token domains, the bot button fallback, Google link format.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
  assert.match(kb.inline_keyboard[0][0].url, /^https:\/\/dates\.example\.workers\.dev\/ics\/i1\.[^/]+\.ics$/);
  assert.deepEqual(await verifyIcsToken(SECRET, kb.inline_keyboard[0][0].url.split('/ics/')[1].slice(0, -4)), { planId: plan.id, ver: 3, kind: 'a' }, "her copy, tied to her token version");
  const local = await dateKeyboard(t, { ...env, APP_URL: 'http://localhost:8787' }, null, plan, her);
  assert.equal(local.inline_keyboard[0][0].callback_data, `ics:${plan.id}`, 'no https URL → send the file');
  const cancelled = await dateKeyboard(t, env, null, { ...plan, state: 'cancelled' }, her);
  assert.equal(cancelled.inline_keyboard.length, 1, 'no calendar button on a cancelled plan');
});
