#!/usr/bin/env node
// Privacy check: personal data that must never be committed (CLAUDE.md → Privacy).
//   node scripts/privacy-check.mjs --staged              pre-commit hook (.githooks/pre-commit): staged
//                                                        added lines, staged file names, author and committer
//   node scripts/privacy-check.mjs --tree                every tracked file and file name in the working tree
//   node scripts/privacy-check.mjs --commits <range>     messages and author / committer of `git rev-list <range>`
//   node scripts/privacy-check.mjs --message <file>      a commit message being written (.githooks/commit-msg):
//                                                        comment lines and the part below the scissors line skipped
//   --report-only                                        print the findings but exit 0 (CI with PRIVACY_ENFORCE: 'false')
//
// Rules. The generic ones live here; the repo-specific terms (real names, real Telegram IDs, …) come
// only from the denylist, which is never committed:
//   CI:     the PRIVACY_DENYLIST Actions secret
//   local:  ~/.config/privacy-denylist/date-plan.txt (or PRIVACY_DENYLIST_FILE)
// Denylist format: one pattern per line, a JavaScript regular expression, case-insensitive. Blank lines
// and lines starting with # are skipped. "denylist rule N" is the pattern on line N.
//   rule 1  email address, other than noreply and example addresses (URL userinfo is not an address)
//   rule 2  phone number, international form (+ country code, then 7 to 13 digits)
//   rule 3  phone number, Finnish mobile (04x or 050, then 6 or 7 digits)
//   rule 4  Telegram group or channel chat ID (-100 and 10 digits)
//   rule 5  Telegram bot token shape (digits:35 characters)
// The output never shows what matched: only the file, the line and the rule number (Actions logs can
// be public, and masking of multi-line secrets is unreliable); a path segment that breaks a rule is
// printed as <redacted>. wrangler.jsonc is skipped: it holds the
// deploy IDs and hostnames on purpose.
import { execFileSync } from 'node:child_process';
import { readFileSync, existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

export const SKIP_CONTENT = new Set(['wrangler.jsonc']);
export const DEFAULT_DENYLIST_FILE = join(homedir(), '.config', 'privacy-denylist', 'date-plan.txt');

const EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/g;
const ALLOWED_EMAIL = [
  /@users\.noreply\.github\.com$/i,
  /^noreply@(?:anthropic\.com|github\.com)$/i,
  /@example\.(?:com|org|net)$/i,
  /\.(?:example|test|invalid|localhost)$/i,
];

/** True if `address` is one of the allowed (non-personal) addresses. */
export const allowedEmail = (address) => ALLOWED_EMAIL.some((re) => re.test(address));

/** Rule 1: an address in the line that isn't allowed and isn't URL userinfo (https://user:pw@host). */
function hasPersonalEmail(line) {
  for (const m of line.matchAll(EMAIL)) {
    if (/:\/\/[^\s/@]*$/.test(line.slice(0, m.index))) continue;
    if (!allowedEmail(m[0])) return true;
  }
  return false;
}

/** The generic rules, numbered from 1. */
export const GENERIC_RULES = [
  { n: 1, test: hasPersonalEmail },
  { n: 2, re: /(?<![\w+])\+\d{1,3}(?:[ -]?\d){6,12}(?!\d)/ },
  { n: 3, re: /(?<![\d.])0(?:4\d|50)[ -]?\d{3}[ -]?\d{3,4}(?![\d.])/ },
  { n: 4, re: /(?<!\d)-100\d{10}(?!\d)/ },
  { n: 5, re: /(?<!\d)\d{8,10}:[A-Za-z0-9_-]{35}(?![A-Za-z0-9_-])/ },
].map((r) => ({ ...r, test: r.test || ((s) => r.re.test(s)) }));

/**
 * Parses the denylist text into rules numbered by line. A pattern that isn't a valid regular
 * expression is an error naming only its line.
 */
export function parseDenylist(text) {
  const rules = [];
  const errors = [];
  String(text || '').split('\n').forEach((raw, i) => {
    const line = raw.replace(/\r$/, '').trim();
    if (!line || line.startsWith('#')) return;
    try {
      const re = new RegExp(line, 'iu');
      rules.push({ n: i + 1, test: (s) => re.test(s) });
    } catch {
      errors.push(`denylist rule ${i + 1}: not a valid regular expression`);
    }
  });
  return { rules, errors };
}

/** Where the denylist comes from: the secret (CI), else the local file, else none. */
export function loadDenylist(env = process.env) {
  if (env.PRIVACY_DENYLIST && env.PRIVACY_DENYLIST.trim()) return { source: 'PRIVACY_DENYLIST', text: env.PRIVACY_DENYLIST };
  const file = env.PRIVACY_DENYLIST_FILE || DEFAULT_DENYLIST_FILE;
  if (existsSync(file)) return { source: file, text: readFileSync(file, 'utf8') };
  return { source: null, text: '' };
}

/** The rule labels a string breaks, e.g. ['rule 1', 'denylist rule 3']. Never the matched text. */
export function check(s, denyRules) {
  const out = [];
  for (const r of GENERIC_RULES) if (r.test(s)) out.push(`rule ${r.n}`);
  for (const r of denyRules) if (r.test(s)) out.push(`denylist rule ${r.n}`);
  return out;
}

/**
 * The path as it may be printed: a segment that breaks a rule becomes <redacted> (a file name can hold
 * the very term the denylist protects).
 */
export function safePath(p, denyRules) {
  const out = p.split('/').map((seg) => (check(seg, denyRules).length ? '<redacted>' : seg)).join('/');
  return check(out, denyRules).length ? '<redacted path>' : out;
}

/** Findings for lines of text: [{ line, rule }] with 1-based line numbers. */
export function checkLines(lines, denyRules) {
  const out = [];
  for (const { n, text } of lines) for (const rule of check(text, denyRules)) out.push({ line: n, rule });
  return out;
}

/** Added lines from a `git diff -U0` of one file: [{ n, text }] with new-file line numbers. */
export function addedLines(diff) {
  const out = [];
  let n = 0;
  for (const l of diff.split('\n')) {
    const h = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(l);
    if (h) { n = Number(h[1]); continue; }
    if (l.startsWith('+++') || l.startsWith('---')) continue;
    if (l.startsWith('+')) out.push({ n: n++, text: l.slice(1) });
  }
  return out;
}

/**
 * The lines of a commit message file that git keeps (default cleanup in the editor): comment lines and
 * everything from the scissors line on are dropped; line numbers are the file's.
 */
export function messageLines(text, commentChar = '#') {
  const out = [];
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].replace(/\r$/, '');
    if (l === `${commentChar} ------------------------ >8 ------------------------`) break;
    if (l.startsWith(commentChar)) continue;
    out.push({ n: i + 1, text: l });
  }
  return out;
}

const isBinary = (buf) => buf.subarray(0, 8000).includes(0);
const numbered = (text) => text.split('\n').map((t, i) => ({ n: i + 1, text: t }));
const git = (args, opts = {}) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { maxBuffer: 256 << 20, ...opts });
const gitText = (args) => git(args, { encoding: 'utf8' });
const nulList = (s) => s.split('\0').filter(Boolean);

function scanStaged(deny, report) {
  const paths = nulList(gitText(['diff', '--cached', '--name-only', '--diff-filter=ACMR', '-z']));
  for (const p of paths) {
    const shown = safePath(p, deny);
    for (const rule of check(p, deny)) report(`${shown} (file name) ${rule}`);
    if (SKIP_CONTENT.has(p)) continue;
    const numstat = gitText(['diff', '--cached', '--numstat', '--', p]);
    if (numstat.startsWith('-\t-\t')) continue; // binary
    const diff = gitText(['diff', '--cached', '-U0', '--no-color', '--no-ext-diff', '--', p]);
    for (const f of checkLines(addedLines(diff), deny)) report(`${shown}:${f.line} ${f.rule}`);
  }
  for (const who of ['AUTHOR', 'COMMITTER']) {
    const ident = gitText(['var', `GIT_${who}_IDENT`]).trim();
    const m = /^(.*) <([^>]*)>/.exec(ident) || [];
    const label = who.toLowerCase();
    if (m[2] && !allowedEmail(m[2])) report(`${label} email rule 1`);
    for (const r of deny) if (r.test(m[1] || '') || r.test(m[2] || '')) report(`${label} denylist rule ${r.n}`);
  }
  return paths.length;
}

function scanTree(deny, report) {
  const paths = nulList(gitText(['ls-files', '-z']));
  for (const p of paths) {
    const shown = safePath(p, deny);
    for (const rule of check(p, deny)) report(`${shown} (file name) ${rule}`);
    if (SKIP_CONTENT.has(p) || !existsSync(p)) continue;
    const buf = readFileSync(p);
    if (isBinary(buf)) continue;
    for (const f of checkLines(numbered(buf.toString('utf8')), deny)) report(`${shown}:${f.line} ${f.rule}`);
  }
  return paths.length;
}

function scanCommits(range, deny, report) {
  const shas = gitText(['rev-list', ...range.split(/\s+/).filter(Boolean)]).split('\n').filter(Boolean);
  for (const sha of shas) {
    const [an, ae, cn, ce, body] = gitText(['log', '-1', '--format=%an%x00%ae%x00%cn%x00%ce%x00%B', sha]).split('\0');
    const id = `commit ${sha.slice(0, 7)}`;
    for (const [label, name, email] of [['author', an, ae], ['committer', cn, ce]]) {
      if (email && !allowedEmail(email)) report(`${id} ${label} email rule 1`);
      for (const r of deny) if (r.test(name) || r.test(email)) report(`${id} ${label} denylist rule ${r.n}`);
    }
    for (const f of checkLines(numbered(body.replace(/\n+$/, '')), deny)) report(`${id} message line ${f.line} ${f.rule}`);
  }
  return shas.length;
}

function scanMessage(file, deny, report) {
  let cc = '#';
  try { cc = gitText(['config', 'core.commentChar']).trim() || '#'; } catch { /* unset */ }
  if (cc === 'auto') cc = '#';
  for (const f of checkLines(messageLines(readFileSync(file, 'utf8'), cc), deny)) report(`commit message line ${f.line} ${f.rule}`);
  return 1;
}

function main(argv) {
  const has = (flag) => argv.includes(flag);
  const reportOnly = has('--report-only');
  const ci = argv.indexOf('--commits');
  const range = ci >= 0 ? argv[ci + 1] : null;
  const mi = argv.indexOf('--message');
  const message = mi >= 0 ? resolve(argv[mi + 1] || '') : null;
  if (!has('--staged') && !has('--tree') && !range && !message) {
    console.error('usage: privacy-check.mjs [--staged] [--tree] [--commits <range>] [--message <file>] [--report-only]');
    return 2;
  }
  git(['rev-parse', '--show-toplevel']);
  process.chdir(gitText(['rev-parse', '--show-toplevel']).trim());

  const { source, text } = loadDenylist();
  const { rules: deny, errors } = parseDenylist(text);
  if (errors.length) { errors.forEach((e) => console.error(`privacy-check: ${e}`)); return 2; }
  console.log(source
    ? `privacy-check: denylist: ${deny.length} rule${deny.length === 1 ? '' : 's'} from ${source === 'PRIVACY_DENYLIST' ? 'the PRIVACY_DENYLIST secret' : source}`
    : `privacy-check: denylist: skipped (no PRIVACY_DENYLIST secret, e.g. a pull request from a fork; no ${DEFAULT_DENYLIST_FILE}). Generic rules only.`);

  const findings = [];
  const report = (s) => { findings.push(s); console.log(s); };
  const done = [];
  if (has('--staged')) done.push(`${scanStaged(deny, report)} staged files`);
  if (has('--tree')) done.push(`${scanTree(deny, report)} files`);
  if (range) done.push(`${scanCommits(range, deny, report)} commits`);
  if (message) done.push(`${scanMessage(message, deny, report)} commit message`);

  const summary = `privacy-check: ${done.join(', ')}: ${findings.length ? `${findings.length} finding${findings.length === 1 ? '' : 's'}` : 'clean'}`;
  if (!findings.length) { console.log(summary); return 0; }
  if (reportOnly) { console.log(`${summary} (report-only, not failing)`); return 0; }
  console.error(`${summary}. Fix them (CLAUDE.md → Privacy); the rule numbers are listed in scripts/privacy-check.mjs.`);
  return 1;
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = main(process.argv.slice(2));
