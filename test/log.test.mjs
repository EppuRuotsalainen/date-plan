// Log lines must never carry URLs, tokens, plan text or names (no server needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scrub, log, logError, tgReason } from '../src/log.js';

test('scrub removes URLs, bot tokens and link/card/calendar tokens', () => {
  const s = scrub('fetch https://api.telegram.org/bot123456:AAH-xyz_1/sendMessage failed for v1.abcDEF12.xyz and c1.aaaa1111.bbbb, i1.cccc2222.dddd');
  assert.ok(!/https?:|123456:|v1\.|c1\.|i1\./.test(s), s);
  assert.ok(scrub('x'.repeat(500)).length <= 200);
});

test('Telegram outcomes are fixed codes, never Telegram\'s free text', () => {
  assert.equal(tgReason({ ok: true }), null);
  assert.equal(tgReason(null), 'no_response');
  assert.equal(tgReason({ ok: false, error_code: 403, description: 'Forbidden: bot was blocked by the user' }), 'blocked');
  assert.equal(tgReason({ ok: false, error_code: 403, description: 'Forbidden: user is deactivated' }), 'blocked');
  assert.equal(tgReason({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }), 'chat_not_found');
  assert.equal(tgReason({ ok: false, error_code: 400, description: "Bad Request: can't parse entities: Sauna tai jotain" }), 'error_400');
});

test('log / logError write one JSON line without secrets', () => {
  const lines = [];
  const [l, e] = [console.log, console.error];
  console.log = (x) => lines.push(x); console.error = (x) => lines.push(x);
  try {
    log('dm', { kind: 'plan', plan: 'AbCdEfGhIjKl', member: 'member0001', ok: false, reason: 'blocked' });
    logError('unhandled', new Error('request to https://dates.example.dev/ics/i1.abcdefgh.ABCDEFGHIJKLMNOPQRSTUV.ics failed'));
  } finally { console.log = l; console.error = e; }
  assert.deepEqual(JSON.parse(lines[0]), { ev: 'dm', kind: 'plan', plan: 'AbCdEfGhIjKl', member: 'member0001', ok: false, reason: 'blocked' });
  const err = JSON.parse(lines[1]);
  assert.equal(err.ev, 'error');
  assert.ok(!/https?:|i1\./.test(err.msg), err.msg);
});
