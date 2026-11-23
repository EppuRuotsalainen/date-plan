// The deploy guard's rules (scripts/deploy-guard.mjs), without git.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productionProblems, stagingWarning, confirmsDatabase, migratePrompt } from '../scripts/deploy-guard.mjs';

const ok = { branch: 'master', changes: [], head: 'a'.repeat(40), remote: 'a'.repeat(40) };

test('production: master, clean and equal to origin/master → deploys', () => {
  assert.deepEqual(productionProblems(ok), []);
});

test('production refuses with a reason: wrong branch, dirty tree, ahead / behind, no fetch', () => {
  const one = (over) => productionProblems({ ...ok, ...over });
  assert.match(one({ branch: 'staging' })[0], /You're on 'staging', not 'master'/);
  assert.match(one({ changes: [' M src/plans.js', '?? public/new.js'] })[0], /isn't clean[\s\S]*M src\/plans\.js[\s\S]*\?\? public\/new\.js/);
  assert.match(one({ remote: 'b'.repeat(40), ahead: 2 })[0], /doesn't match origin\/master.*2 commits not on GitHub/);
  assert.match(one({ remote: 'b'.repeat(40), behind: 1 })[0], /1 commit on GitHub you don't have/);
  assert.match(one({ fetchError: 'Could not resolve host' })[0], /Couldn't fetch origin\/master/);
  assert.equal(productionProblems({ ...ok, changes: [' M x'], remote: 'b'.repeat(40), ahead: 1 }).length, 2, 'every reason at once');
  assert.equal(one({ branch: 'staging', remote: 'b'.repeat(40), ahead: 4 }).length, 1, 'off master: just the branch');
});

test('staging: only a warning off the staging branch', () => {
  assert.equal(stagingWarning('staging'), null);
  assert.match(stagingWarning('master'), /Deploying 'master' to staging.*Continuing/);
});

test('production migrations: the prompt names the database; only its exact name confirms', () => {
  assert.match(migratePrompt('dates'), /PRODUCTION database 'dates'.*Type dates to continue/);
  assert.equal(confirmsDatabase('dates', 'dates'), true);
  assert.equal(confirmsDatabase(' dates\n', 'dates'), true);
  for (const a of ['', 'y', 'yes', 'dates-staging', 'Dates']) assert.equal(confirmsDatabase(a, 'dates'), false, a);
});

test('release: pending migrations read from wrangler\'s list', async () => {
  const { hasPendingMigrations } = await import('../scripts/release.mjs');
  assert.equal(hasPendingMigrations('Resource location: remote\n\n✅ No migrations to apply!\n'), false);
  assert.equal(hasPendingMigrations('Migrations to be applied:\n┌──────────────────────────┐\n│ name                     │\n│ 0004_suggestions.sql     │\n└──────────────────────────┘\n'), true);
  assert.throws(() => hasPendingMigrations('✘ [ERROR] Couldn\'t find a D1 DB'), /unexpected output/);
});
