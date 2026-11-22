#!/usr/bin/env node
// Delete ALL data in the STAGING database (schema stays). Production is never touched:
// the environment is hard-wired to "staging" and the database name must contain "staging".
//
//   node scripts/wipe-staging.mjs          asks you to type "wipe"
//   node scripts/wipe-staging.mjs --yes    no prompt
//
// Afterwards: node scripts/setup.mjs init --remote --env staging   (new pair + links)
import { execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { readConfig } from './lib/config.mjs';

const CFG = readConfig('staging');
if (!/staging/.test(CFG.dbName) || !/staging/.test(CFG.workerName)) {
  console.error(`Refusing: "${CFG.dbName}" does not look like a staging database.`);
  process.exit(1);
}
if (!process.argv.includes('--yes')) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await new Promise((r) => rl.question(`Delete ALL data in ${CFG.dbName} (staging)? Type "wipe": `, (a) => { rl.close(); r(a.trim()); }));
  if (answer !== 'wipe') { console.log('Cancelled.'); process.exit(0); }
}
const sql = ['rate_limits', 'plan_views', 'tg_messages', 'tg_invites', 'responses', 'plans', 'members', 'pairs']
  .map((t) => `DELETE FROM ${t};`).join(' ');
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
execFileSync(npx, ['wrangler', 'd1', 'execute', CFG.dbName, '--remote', ...CFG.envArgs, '--command', sql], { stdio: 'inherit' });
console.log(`\nStaging data wiped. Create a fresh pair with:\n  node scripts/setup.mjs init --remote --env staging`);
console.log('Your Telegram chat with the test bot stays; send a new invite from ⚙ Settings to link it again.');
