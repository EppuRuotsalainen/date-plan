// The privacy check (scripts/privacy-check.mjs): the rules, and the script run in throwaway git
// repos. No Worker needed. The denylist term here is made up; real terms never go in the repo.
// The sample email, phone and chat ID are assembled at run time, so this file passes the check itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { check, parseDenylist, addedLines, allowedEmail, loadDenylist, safePath, messageLines } from '../scripts/privacy-check.mjs';

const SCRIPT = resolve('scripts/privacy-check.mjs');
const TERM = 'Zorblax';
const GMAIL = ['someone', 'gmail.com'].join('@');
const PHONE_INTL = ['+358', '40 123 4567'].join(' ');
const PHONE_FI = ['040', '123 4567'].join(' ');
const CHAT = (tail) => `-100${tail}`;
const { rules: deny } = parseDenylist(`# made-up test list\n\n${TERM}\n${CHAT('9876543210')}\n`);

test('generic rules: personal email, phone numbers, chat ID and bot token shapes', () => {
  assert.deepEqual(check(`mail me at ${GMAIL}`, []), ['rule 1']);
  assert.deepEqual(check(`call ${PHONE_INTL}`, []), ['rule 2']);
  assert.deepEqual(check(`call ${PHONE_FI}`, []), ['rule 3']);
  assert.deepEqual(check(`chat ${CHAT('1234567890')}`, []), ['rule 4']);
  assert.deepEqual(check(`token 123456789:${'A'.repeat(35)}`, []), ['rule 5']);
});

test('generic rules: allowed addresses, URL userinfo and the test fixtures stay clean', () => {
  for (const s of [
    'Co-Authored-By: Claude <noreply@anthropic.com>',
    '1+EppuRuotsalainen@users.noreply.github.com',
    'a@example.com, b@site.test',
    'https://user:pw@evil.fi',
    'TG_CHAT_ID=1001', '9000000000000', 'TG_BOT_TOKEN:123456:fake-test-token',
    'v1.0.0 2026-11-24 version 0.4.12345678',
  ]) assert.deepEqual(check(s, []), [], s);
  assert.equal(allowedEmail('noreply@anthropic.com'), true);
  assert.equal(allowedEmail(GMAIL), false);
});

test('denylist: case-insensitive, numbered by file line, comments and blanks skipped', () => {
  assert.deepEqual(check(`${TERM.toUpperCase()}_TG`, deny), ['denylist rule 3']);
  assert.deepEqual(check(`chat ${CHAT('9876543210')}`, deny), ['rule 4', 'denylist rule 4']);
  assert.deepEqual(parseDenylist('ok\n(unclosed\n').errors, ['denylist rule 2: not a valid regular expression']);
});

test('denylist source: the secret first, then the local file, else skipped', () => {
  assert.equal(loadDenylist({ PRIVACY_DENYLIST: 'x', PRIVACY_DENYLIST_FILE: '/nonexistent' }).source, 'PRIVACY_DENYLIST');
  assert.equal(loadDenylist({ PRIVACY_DENYLIST: ' \n', PRIVACY_DENYLIST_FILE: '/nonexistent' }).source, null);
});

test('safePath: a segment that breaks a rule is redacted, the rest stays', () => {
  const { rules } = parseDenylist(TERM);
  assert.equal(safePath(`docs/${TERM}-notes/a.md`, rules), 'docs/<redacted>/a.md');
  assert.equal(safePath('src/app.js', rules), 'src/app.js');
});

test('addedLines: new-file line numbers from a -U0 diff', () => {
  const diff = 'diff --git a/x b/x\n--- a/x\n+++ b/x\n@@ -2,0 +3,2 @@\n+three\n+four\n@@ -9 +11 @@\n-old\n+eleven\n';
  assert.deepEqual(addedLines(diff), [{ n: 3, text: 'three' }, { n: 4, text: 'four' }, { n: 11, text: 'eleven' }]);
});

test('messageLines: comments and the scissors part dropped, file line numbers kept', () => {
  const text = 'subject\n\nbody\n# a comment\nmore\n# ------------------------ >8 ------------------------\ndiff below\n';
  assert.deepEqual(messageLines(text).filter((l) => l.text), [{ n: 1, text: 'subject' }, { n: 3, text: 'body' }, { n: 5, text: 'more' }]);
  assert.deepEqual(messageLines(';c\nx', ';'), [{ n: 2, text: 'x' }]);
});

/** A throwaway repo; `run(args)` runs the script there with the test denylist. */
function repo(t) {
  const dir = mkdtempSync(join(tmpdir(), 'privacy-check-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const env = { ...process.env, PRIVACY_DENYLIST: `${TERM}\n`, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1',
    GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com' };
  const git = (...a) => execFileSync('git', a, { cwd: dir, env, encoding: 'utf8' });
  git('init', '-q', '-b', 'main');
  const run = (...a) => spawnSync(process.execPath, [SCRIPT, ...a], { cwd: dir, env, encoding: 'utf8' });
  return { dir, git, run, env };
}

test('--staged: only added lines, with file:line and rule; the match is never printed', (t) => {
  const { dir, git, run } = repo(t);
  writeFileSync(join(dir, 'old.txt'), `line one\n${TERM} was here before\n`);
  git('add', '.'); git('commit', '-q', '-m', 'base');
  writeFileSync(join(dir, 'old.txt'), `line one\n${TERM} was here before\nnew: ${TERM.toLowerCase()}\n`);
  writeFileSync(join(dir, 'wrangler.jsonc'), `{ "x": "${TERM}" }\n`);
  writeFileSync(join(dir, 'img.bin'), Buffer.from([0, 1, 2, ...Buffer.from(TERM)]));
  git('add', '.');
  const r = run('--staged');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^old\.txt:3 denylist rule 1$/m);
  assert.doesNotMatch(r.stdout, /old\.txt:2|wrangler|img\.bin/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(TERM, 'i'), 'never prints the match');
});

test('--staged: a personal author email and a file name are findings too', (t) => {
  const { dir, git, run, env } = repo(t);
  mkdirSync(join(dir, `${TERM}-notes`));
  writeFileSync(join(dir, `${TERM}-notes`, 'a.txt'), 'fine\n');
  git('add', '.');
  const r = spawnSync(process.execPath, [SCRIPT, '--staged'], { cwd: dir, encoding: 'utf8', env: { ...env, GIT_AUTHOR_EMAIL: GMAIL } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^<redacted>\/a\.txt \(file name\) denylist rule 1$/m);
  assert.match(r.stdout, /^author email rule 1$/m);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${TERM}|gmail`, 'i'));
});

test('--tree and --commits: files, messages and emails; --report-only exits 0', (t) => {
  const { dir, git, run } = repo(t);
  writeFileSync(join(dir, 'a.md'), `ok\ncall ${PHONE_INTL}\n`);
  git('add', '.'); git('commit', '-q', '-m', `subject\n\nbody mentions ${TERM}`);
  const r = run('--tree', '--commits', 'HEAD');
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^a\.md:2 rule 2$/m);
  assert.match(r.stdout, /^commit [0-9a-f]{7} message line 3 denylist rule 1$/m);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(`${TERM}|358`, 'i'));
  const ro = run('--tree', '--commits', 'HEAD', '--report-only');
  assert.equal(ro.status, 0);
  assert.match(ro.stdout, /2 findings \(report-only, not failing\)/);
});

test('no denylist: says skipped, generic rules still run', (t) => {
  const { dir, git, env } = repo(t);
  writeFileSync(join(dir, 'a.md'), 'clean\n');
  git('add', '.'); git('commit', '-q', '-m', 'c');
  const r = spawnSync(process.execPath, [SCRIPT, '--tree'], { cwd: dir, encoding: 'utf8',
    env: { ...env, PRIVACY_DENYLIST: '', PRIVACY_DENYLIST_FILE: join(dir, 'none.txt') } });
  assert.equal(r.status, 0);
  assert.match(r.stdout, /denylist: skipped/);
  assert.match(r.stdout, /1 files: clean/);
});

test('--message: the commit-msg hook check, with the same output rule', (t) => {
  const { dir, run } = repo(t);
  const msg = join(dir, 'MSG');
  writeFileSync(msg, `subject\n\nabout ${TERM}\n# ${TERM} in a comment is dropped by git\n`);
  const r = run('--message', msg);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^commit message line 3 denylist rule 1$/m);
  assert.doesNotMatch(r.stdout, /line 4/);
  assert.doesNotMatch(r.stdout + r.stderr, new RegExp(TERM, 'i'));
  writeFileSync(msg, 'subject\n\nCo-Authored-By: Claude <noreply@anthropic.com>\n');
  assert.equal(run('--message', msg).status, 0);
});
