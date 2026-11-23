#!/usr/bin/env node
// Deploy-time asset build (run by npm run deploy / staging:deploy; no build step for the code itself):
//
//   public/  →  dist/   (git-ignored; wrangler deploys dist/ with --assets)
//
// 1. Versioned copies: js/, i18n/, fonts/ and app.css also go to dist/v/<hash>/…, where <hash> is a
//    hash of their contents. index.html and cal.html point there, and _headers caches /v/* for a year
//    (immutable): repeat opens don't re-check every file, and each release gets a new folder, so
//    nothing goes stale. Relative imports between modules keep working inside the folder; the i18n
//    fetch and the font URL are relative too (new URL(…, import.meta.url), url("fonts/…")).
//    The unversioned files stay, for pages cached from before a release.
// 2. <link rel="modulepreload"> for every module a page loads (its import graph, including the
//    dynamic import of telegram.js), so they're fetched in parallel instead of import by import.
//
// 3. Exactly the commit: only files git tracks in public/ are copied (an ignored or stray file there
//    never ships).
// 4. With --keep-previous <env>: the live site's current version folder (/v/<old hash>/) is fetched
//    and kept for one more release, so a page left open across a deploy can still load what it
//    loads later (e.g. the other language's i18n file). If that still fails, the app reloads itself.
//
//   node scripts/build-assets.mjs [--out dist] [--keep-previous production|staging]
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { join, dirname, relative, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readConfig } from './lib/config.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'public');
const VERSIONED = ['js', 'i18n', 'fonts', 'app.css'];
const PAGES = ['index.html', 'cal.html'];

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : [p];
});

/** The files to ship: those git tracks under src (all files when src isn't in a git checkout). Absolute paths. */
export function sourceFiles(src = SRC) {
  try {
    const out = execFileSync('git', ['ls-files', '-z', '--', '.'], { cwd: src, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const list = out.split('\0').filter(Boolean).map((f) => join(src, f));
    if (list.length) return list;
  } catch { /* not a git checkout */ }
  return files(src);
}

/** Content hash of everything that gets versioned (12 hex). */
export function assetHash(src = SRC) {
  const h = createHash('sha256');
  const versioned = (f) => VERSIONED.some((name) => { const r = relative(src, f); return r === name || r.startsWith(name + '/'); });
  for (const f of sourceFiles(src).filter(versioned).sort()) {
    h.update(relative(src, f)); h.update('\0'); h.update(readFileSync(f)); h.update('\0');
  }
  return h.digest('hex').slice(0, 12);
}

const IMPORT_RE = /(?:import|export)\s[^'"]*?from\s*['"]([^'"]+)['"]|import\s*\(\s*['"]([^'"]+)['"]\s*\)|import\s*['"]([^'"]+)['"]/g;
/** Every module a page loads, starting from its entry (site paths like "/js/app.js"), in a stable order. */
export function moduleGraph(entry, src = SRC) {
  const seen = new Set();
  const walk = (sitePath) => {
    if (seen.has(sitePath)) return;
    seen.add(sitePath);
    const code = readFileSync(join(src, sitePath), 'utf8').replace(/\/\*[\s\S]*?\*\/|^\s*\/\/.*$/gm, '');
    for (const m of code.matchAll(IMPORT_RE)) {
      const spec = m[1] || m[2] || m[3];
      if (spec.startsWith('.')) walk(posix.normalize(posix.join(posix.dirname(sitePath), spec)));
    }
  };
  walk(entry);
  return [...seen];
}

/** A page with versioned asset URLs and a modulepreload for each module it loads. */
export function rewritePage(html, hash, src = SRC) {
  const v = `/v/${hash}`;
  const entries = [...html.matchAll(/<script type="module" src="(\/js\/[^"]+)"/g)].map((m) => m[1]);
  const mods = entries.flatMap((e) => moduleGraph(e, src));
  const preload = [...new Set(mods)].map((m) => `  <link rel="modulepreload" href="${v}${m}">`).join('\n');
  return html
    .replace(/(href|src)="\/(js\/[^"]+|app\.css|fonts\/[^"]+)"/g, `$1="${v}/$2"`)
    .replace(/(\s*)<script type="module"/, `\n${preload}$1<script type="module"`);
}

export function build(out = join(ROOT, 'dist'), src = SRC) {
  const hash = assetHash(src);
  rmSync(out, { recursive: true, force: true }); // always fresh
  const copy = (f, to) => { mkdirSync(dirname(to), { recursive: true }); cpSync(f, to); };
  for (const f of sourceFiles(src)) {
    const r = relative(src, f);
    copy(f, join(out, r));
    if (VERSIONED.some((name) => r === name || r.startsWith(name + '/'))) copy(f, join(out, 'v', hash, r));
  }
  for (const page of PAGES) if (existsSync(join(src, page))) writeFileSync(join(out, page), rewritePage(readFileSync(join(src, page), 'utf8'), hash, src));
  return hash;
}

/**
 * Keep the live site's current version folder in out/ for one more release: read which /v/<hash>/
 * its pages use, and download every file in it (the pages' assets and modulepreloads, both
 * languages, the fonts its app.css uses). Returns { hash, files } (hash null: nothing to keep).
 */
export async function keepPrevious(out, liveUrl, newHash, { langs = readdirSync(join(SRC, 'i18n')).map((f) => f.replace(/\.json$/, '')), fetchImpl = fetch } = {}) {
  const get = async (path) => {
    const r = await fetchImpl(liveUrl + path + (path.includes('?') ? '&' : '?') + 'b=' + Date.now(), { headers: { 'cache-control': 'no-cache' } });
    if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  };
  const pages = (await Promise.all(['/', '/cal'].map((p) => get(p).then(String).catch(() => '')))).join('\n');
  const old = /\/v\/([0-9a-f]{12})\//.exec(pages)?.[1];
  if (!old || old === newHash) return { hash: null, files: 0 };
  const paths = new Set([...pages.matchAll(new RegExp(`/v/${old}/[^"'\\s>]+`, 'g'))].map((m) => m[0]));
  for (const l of langs) paths.add(`/v/${old}/i18n/${l}.json`);
  const css = paths.has(`/v/${old}/app.css`) ? String(await get(`/v/${old}/app.css`)) : '';
  for (const m of css.matchAll(/url\("?(fonts\/[^")]+)"?\)/g)) paths.add(`/v/${old}/${m[1]}`);
  for (const p of paths) {
    const to = join(out, p);
    mkdirSync(dirname(to), { recursive: true });
    writeFileSync(to, await get(p));
  }
  return { hash: old, files: paths.size };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const arg = (n) => { const i = process.argv.indexOf(n); return i > -1 ? process.argv[i + 1] : null; };
  const out = arg('--out') ? join(process.cwd(), arg('--out')) : join(ROOT, 'dist');
  const hash = build(out);
  console.log(`✓ assets built: ${relative(ROOT, out) || out}/ (versioned /v/${hash}/, modulepreload in ${PAGES.join(', ')})`);
  const keep = arg('--keep-previous');
  if (keep) {
    const live = readConfig(keep === 'production' ? undefined : keep).appUrl;
    try {
      const k = await keepPrevious(out, live, hash);
      console.log(k.hash ? `✓ kept the live version /v/${k.hash}/ (${k.files} files) for pages still open` : '  (the live site has no other version folder to keep)');
    } catch (e) {
      console.warn(`⚠️  couldn't keep the live version folder (${e.message}); pages open across this deploy reload themselves if they need it`);
    }
  }
}
