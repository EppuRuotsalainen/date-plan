// The deploy-time asset build (scripts/build-assets.mjs): versioned, immutable-cached assets and a
// modulepreload for every module. No server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, cpSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, moduleGraph, assetHash } from '../scripts/build-assets.mjs';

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
