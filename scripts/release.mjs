#!/usr/bin/env node
// npm run release: staging → production in one go, with the same guards as by hand.
//   1. fast-forward master to staging      (git merge --ff-only; a clean tree is required)
//   2. push master                         (GitHub marks an open staging → master PR as merged)
//   3. migrate the production database     only if migrations are pending (guarded: you type its name)
//   4. deploy                              (guarded: npm run deploy)
//   5. push staging, switch back to staging
// Stops at the first failing step with the reason. Safe to run again: done steps are no-ops.
// See docs/STAGING.md → Branches.
import { execFileSync, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

/** From `wrangler d1 migrations list … --remote`: are there migrations to apply? */
export function hasPendingMigrations(output) {
  if (/No migrations to apply/i.test(output)) return false;
  if (/\b\d{4}_[\w-]+\.sql\b/.test(output)) return true;
  throw new Error('unexpected output from wrangler d1 migrations list');
}

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const run = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status === 0;
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

class Stop extends Error {}
const step = (n, text) => console.log(`\n── ${n}/5 ${text}`);
const fail = (what, hint) => { throw new Stop(`${what}${hint ? `\n   ${hint}` : ''}`); };

function main() {
  const start = git('rev-parse', '--abbrev-ref', 'HEAD');
  if (git('status', '--porcelain')) fail('The working tree isn\'t clean.', 'Commit or stash first (git status).');
  try { git('fetch', '--quiet', 'origin'); } catch { fail('Couldn\'t fetch origin.', 'Check the connection.'); }
  const commits = git('log', '--oneline', 'origin/master..staging');
  console.log(commits ? `Releasing to production:\n${commits.split('\n').map((l) => `  ${l}`).join('\n')}` : 'master already has everything on staging: checking migrations and deploying.');

  try {
    step(1, 'fast-forward master to staging');
    if (!run('git', ['switch', '--quiet', 'master'])) fail('Couldn\'t switch to master.');
    if (!run('git', ['merge', '--ff-only', '--quiet', 'origin/master'])) fail('Local master has commits that aren\'t on GitHub.', 'Look at git log origin/master..master and sort it out by hand.');
    if (!run('git', ['merge', '--ff-only', 'staging'])) fail('master can\'t fast-forward to staging (master has a commit staging doesn\'t).', 'git switch staging && git merge master, test, then npm run release again.');

    step(2, 'push master');
    if (!run('git', ['push', '--quiet', 'origin', 'master'])) fail('git push origin master failed.');

    step(3, 'production database migrations');
    let out;
    // --env= : the top-level (production) environment, explicitly
    try { out = execFileSync(npx, ['wrangler', 'd1', 'migrations', 'list', 'dates', '--remote', '--env='], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }); } catch (e) { fail('Couldn\'t list the production migrations.', (e.stderr || e.message || '').toString().trim().split('\n').pop()); }
    let pending;
    try { pending = hasPendingMigrations(out); } catch (e) { fail(e.message, out.trim().split('\n').slice(-3).join(' / ')); }
    if (!pending) console.log('No pending migrations.');
    else if (!run(npm, ['run', '--silent', 'db:migrate:remote'])) fail('The migration didn\'t run (not confirmed, or it failed). Production code is NOT deployed.', 'Run npm run release yourself in a terminal to confirm the migration; master is already pushed, so it goes straight to this step.');

    step(4, 'deploy to production');
    if (!run(npm, ['run', '--silent', 'deploy'])) fail('The deploy failed.', 'Fix the cause and run npm run release again.');

    step(5, 'push staging');
    if (!run('git', ['push', '--quiet', 'origin', 'staging'])) fail('git push origin staging failed (production is deployed).');
    console.log(`\n✓ Released master ${git('rev-parse', '--short', 'HEAD')} to production.`);
    return 0;
  } catch (e) {
    if (!(e instanceof Stop)) throw e;
    console.error(`\n✋ Release stopped: ${e.message}`);
    return 1;
  } finally {
    // back where you work (staging), unless that would lose something
    if (git('rev-parse', '--abbrev-ref', 'HEAD') !== 'staging' && !git('status', '--porcelain')) run('git', ['switch', '--quiet', start === 'master' ? 'master' : 'staging']);
    console.log(`(on ${git('rev-parse', '--abbrev-ref', 'HEAD')})`);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try { process.exitCode = main(); } catch (e) { console.error(`\n✋ Release stopped: ${e.message}`); process.exitCode = 1; }
}
