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
//   node scripts/build-assets.mjs [--out dist]
import { readFileSync, writeFileSync, readdirSync, statSync, rmSync, mkdirSync, cpSync, existsSync } from 'node:fs';
import { join, dirname, relative, posix } from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const SRC = join(ROOT, 'public');
const VERSIONED = ['js', 'i18n', 'fonts', 'app.css'];
const PAGES = ['index.html', 'cal.html'];

const files = (dir) => readdirSync(dir).flatMap((n) => {
  const p = join(dir, n);
  return statSync(p).isDirectory() ? files(p) : [p];
});

/** Content hash of everything that gets versioned (12 hex). */
export function assetHash(src = SRC) {
  const h = createHash('sha256');
  for (const name of VERSIONED) {
    const p = join(src, name);
    for (const f of (statSync(p).isDirectory() ? files(p) : [p]).sort()) {
      h.update(relative(src, f)); h.update('\0'); h.update(readFileSync(f)); h.update('\0');
    }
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
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  cpSync(src, out, { recursive: true });
  for (const name of VERSIONED) cpSync(join(src, name), join(out, 'v', hash, name), { recursive: true });
  for (const page of PAGES) if (existsSync(join(src, page))) writeFileSync(join(out, page), rewritePage(readFileSync(join(src, page), 'utf8'), hash, src));
  return hash;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const i = process.argv.indexOf('--out');
  const out = i > -1 ? join(process.cwd(), process.argv[i + 1]) : join(ROOT, 'dist');
  const hash = build(out);
  console.log(`✓ assets built: ${relative(ROOT, out) || out}/ (versioned /v/${hash}/, modulepreload in ${PAGES.join(', ')})`);
}
