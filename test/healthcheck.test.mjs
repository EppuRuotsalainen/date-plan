// Healthchecks ping from the 2-minute cron (no server needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { pingHealthcheck } from '../src/healthcheck.js';

const HC = 'https://hc-ping.com/00000000-0000-4000-8000-000000000000';
const capture = async (fn) => {
  const lines = []; const l = console.log; console.log = (x) => lines.push(x);
  try { return [await fn(), lines]; } finally { console.log = l; }
};

test('skipped when HC_PING_URL is not set (staging, local)', async () => {
  let called = false;
  assert.equal(await pingHealthcheck({}, true, async () => { called = true; }), 'skipped');
  assert.equal(called, false);
});

test('pings the URL on success and <url>/fail on a failed run; never logs the URL', async () => {
  const urls = [];
  const fake = async (u, init) => { urls.push(u); assert.ok(init.signal, 'has a timeout'); return { ok: true, status: 200 }; };
  const [r, lines] = await capture(() => pingHealthcheck({ HC_PING_URL: HC }, true, fake));
  assert.equal(r, 'pinged');
  await capture(() => pingHealthcheck({ HC_PING_URL: HC + '/' }, false, fake));
  assert.deepEqual(urls, [HC, HC + '/fail']);
  assert.ok(!lines.join('').includes('hc-ping') && !lines.join('').includes('00000000'), 'URL is a secret: not logged');
});

test('network errors, timeouts and HTTP errors never throw', async () => {
  const [a] = await capture(() => pingHealthcheck({ HC_PING_URL: HC }, true, async () => { throw new TypeError('network'); }));
  assert.equal(a, 'error');
  const timeout = async () => { const e = new Error('t'); e.name = 'TimeoutError'; throw e; };
  const [b, lines] = await capture(() => pingHealthcheck({ HC_PING_URL: HC }, true, timeout));
  assert.equal(b, 'error');
  assert.match(lines[0], /"reason":"timeout"/);
  const [c] = await capture(() => pingHealthcheck({ HC_PING_URL: HC }, true, async () => ({ ok: false, status: 404 })));
  assert.equal(c, 'http_error');
  const [d] = await capture(() => pingHealthcheck({ HC_PING_URL: 'http://evil.example/x' }, true, async () => assert.fail('no request to a non-https URL')));
  assert.equal(d, 'bad_url');
});
