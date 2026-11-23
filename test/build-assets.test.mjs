// The deploy-time asset build (scripts/build-assets.mjs): versioned, immutable-cached assets and a
// modulepreload for every module. No server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, cpSync, appendFileSync, writeFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, moduleGraph, assetHash, keepPrevious } from '../scripts/build-assets.mjs';

const PUBLIC = new URL('../public/', import.meta.url).pathname;

test('index.html: versioned URLs, and a modulepreload for every module the app loads (dynamic telegram.js too)', () => {
  const out = mkdtempSync(join(tmpdir(), 'assets-'));
  const hash = build(out);
  const html = readFileSync(join(out, 'index.html'), 'utf8');
  const v = `/v/${hash}`;
  assert.match(html, new RegExp(`<script type="module" src="${v}/js/app.js">`));
  assert.match(html, new RegExp(`<link rel="stylesheet" href="${v}/app.css">`));
  assert.match(html, new RegExp(`href="${v}/fonts/bricolage-grotesque-latin.woff2"`));
  const graph = moduleGraph('/js/app.js');
  for (const m of ['/js/app.js', '/js/telegram.js', '/js/views/plan.js', '/js/shared/reminders.js', '/js/editors.js']) assert.ok(graph.includes(m), m);
  const preloads = [...html.matchAll(/<link rel="modulepreload" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(preloads.sort(), graph.map((m) => v + m).sort(), 'one per module, nothing else');
  for (const url of preloads) assert.ok(existsSync(join(out, url)), `exists: ${url}`);
  assert.match(readFileSync(join(out, 'cal.html'), 'utf8'), new RegExp(`src="${v}/js/cal.js"`));
  // relative URLs resolve inside the versioned folder
  assert.ok(existsSync(join(out, 'v', hash, 'i18n', 'fi.json')));
  assert.match(readFileSync(join(out, 'v', hash, 'app.css'), 'utf8'), /url\("fonts\/bricolage-grotesque-latin\.woff2"\)/);
  assert.ok(existsSync(join(out, 'v', hash, 'fonts', 'bricolage-grotesque-latin.woff2')));
  assert.match(readFileSync(join(out, '_headers'), 'utf8'), /\/v\/\*\s+Cache-Control: public, max-age=31536000, immutable/);
  assert.ok(existsSync(join(out, 'js', 'app.js')), 'the unversioned files stay too');
});

test('the version follows the content: same files, same hash; a changed file, a new hash', () => {
  const copy = mkdtempSync(join(tmpdir(), 'public-'));
  cpSync(PUBLIC, copy, { recursive: true });
  assert.equal(assetHash(copy), assetHash(PUBLIC));
  appendFileSync(join(copy, 'js', 'ui.js'), '\n// changed\n');
  assert.notEqual(assetHash(copy), assetHash(PUBLIC));
});

test('only files git tracks ship (an untracked or ignored file in public/ never does)', () => {
  const stray = join(PUBLIC, 'zz-untracked-test.txt');
  writeFileSync(stray, 'not in git');
  try {
    const out = mkdtempSync(join(tmpdir(), 'assets-'));
    build(out);
    assert.equal(existsSync(join(out, 'zz-untracked-test.txt')), false);
    assert.ok(existsSync(join(out, 'index.html')) && existsSync(join(out, '_headers')));
  } finally { rmSync(stray, { force: true }); }
});

test('--keep-previous: the live site\'s version folder stays for one more release (incl. the language loaded later)', async () => {
  const old = 'aaaaaaaaaaaa';
  const live = {
    '/': `<link rel="stylesheet" href="/v/${old}/app.css"><link rel="modulepreload" href="/v/${old}/js/ui.js"><script type="module" src="/v/${old}/js/app.js"></script>`,
    '/cal': `<script src="/v/${old}/js/cal.js" defer></script>`,
    [`/v/${old}/app.css`]: '@font-face { src: url("fonts/f.woff2") }',
    [`/v/${old}/js/ui.js`]: 'export const ui = 1;', [`/v/${old}/js/app.js`]: 'import "./ui.js";', [`/v/${old}/js/cal.js`]: '1',
    [`/v/${old}/i18n/fi.json`]: '{"a":"fi"}', [`/v/${old}/i18n/en.json`]: '{"a":"en"}', [`/v/${old}/fonts/f.woff2`]: 'FONT',
  };
  const server = createServer((req, res) => {
    const body = live[new URL(req.url, 'http://x').pathname];
    res.writeHead(body ? 200 : 404).end(body || '');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const out = mkdtempSync(join(tmpdir(), 'assets-'));
    const hash = build(out);
    const k = await keepPrevious(out, `http://127.0.0.1:${server.address().port}`, hash, { langs: ['fi', 'en'] });
    assert.deepEqual(k, { hash: old, files: 7 }); // 4 from the pages, 2 languages, 1 font
    assert.equal(readFileSync(join(out, 'v', old, 'i18n', 'en.json'), 'utf8'), '{"a":"en"}', 'the other language, loaded later by an open page');
    for (const f of ['js/app.js', 'js/ui.js', 'js/cal.js', 'app.css', 'fonts/f.woff2']) assert.ok(existsSync(join(out, 'v', old, f)), f);
    assert.ok(existsSync(join(out, 'v', hash, 'js', 'app.js')), 'and the new release');
    // the live site already runs this release: nothing to keep
    live['/'] = `<script type="module" src="/v/${hash}/js/app.js"></script>`; live['/cal'] = '';
    assert.deepEqual(await keepPrevious(out, `http://127.0.0.1:${server.address().port}`, hash, { langs: ['fi'] }), { hash: null, files: 0 });
  } finally { server.close(); }
});

test('a page from an older release: only a 404 under /v/<hash>/ counts', async () => {
  const { isOldReleaseAsset } = await import('../public/js/state.js');
  assert.equal(isOldReleaseAsset('https://x/v/0123456789ab/i18n/en.json', 404), true);
  assert.equal(isOldReleaseAsset('https://x/v/0123456789ab/i18n/en.json', 200), false);
  assert.equal(isOldReleaseAsset('http://localhost:8787/i18n/en.json', 404), false, 'local dev (unversioned) never reloads');
});
