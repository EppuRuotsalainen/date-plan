#!/usr/bin/env node
// Runs before every deploy (package.json):
//   npm run deploy          → node scripts/deploy-guard.mjs && wrangler deploy
//     Production only gets what's on master and on GitHub: refuses unless on master, the working
//     tree is clean (untracked files too: wrangler uploads public/ as it is on disk), and master
//     is exactly origin/master (fetched first).
//   npm run staging:deploy  → node scripts/deploy-guard.mjs --staging && wrangler deploy --env staging
//     Only warns when not on the staging branch.
//   npm run db:migrate:remote → node scripts/deploy-guard.mjs --migrate dates && wrangler d1 migrations apply dates --remote
//     The production checks, then you type the production database's name to go on.
// See docs/STAGING.md → Branches.
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { createInterface } from 'node:readline/promises';

/** Why production can't be deployed from this state ([] = fine). */
export function productionProblems({ branch, changes = [], head, remote, ahead = 0, behind = 0, fetchError = null }) {
  const out = [];
  if (branch !== 'master') out.push(`You're on '${branch}', not 'master'. Production only gets what's merged into master: git switch master && git merge --ff-only staging`);
  if (changes.length) {
    const list = changes.slice(0, 8).map((l) => `      ${l}`).join('\n') + (changes.length > 8 ? `\n      … and ${changes.length - 8} more` : '');
    out.push(`The working tree isn't clean (wrangler would use these files as they are on disk):\n${list}\n    Commit or stash them first.`);
  }
  if (fetchError) out.push(`Couldn't fetch origin/master to compare (${fetchError}). Check your connection and try again.`);
  else if (branch === 'master' && head && remote && head !== remote) { // (on another branch the first reason says enough)
    const what = [ahead && `${ahead} commit${ahead > 1 ? 's' : ''} not on GitHub (git push origin master)`, behind && `${behind} commit${behind > 1 ? 's' : ''} on GitHub you don't have (git pull --ff-only)`]
      .filter(Boolean).join(', ');
    out.push(`master (${head.slice(0, 7)}) doesn't match origin/master (${remote.slice(0, 7)}): ${what}.`);
  }
  return out;
}

/** Migrations: the typed answer must be the database's exact name. */
export const confirmsDatabase = (answer, db) => (answer || '').trim() === db;
export const migratePrompt = (db) => `Apply new migrations to the PRODUCTION database '${db}' (live data)? Type ${db} to continue: `;

/** The staging warning, or null. */
export const stagingWarning = (branch) =>
  branch === 'staging' ? null : `Deploying '${branch}' to staging (new work normally goes on the 'staging' branch). Continuing.`;

const gitRaw = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const git = (...args) => gitRaw(...args).trim();

async function main() {
  const branch = git('rev-parse', '--abbrev-ref', 'HEAD');
  const migrateAt = process.argv.indexOf('--migrate');
  const db = migrateAt > -1 ? process.argv[migrateAt + 1] : null;
  if (migrateAt > -1 && !db) { console.error('✋ --migrate needs the database name'); return 1; }
  if (process.argv.includes('--staging')) {
    const w = stagingWarning(branch);
    if (w) console.warn(`⚠️  ${w}`);
    return 0;
  }
  const changes = gitRaw('status', '--porcelain').split('\n').filter(Boolean); // untrimmed: "XY path"
  let fetchError = null;
  try { git('fetch', '--quiet', 'origin', 'master'); } catch (e) { fetchError = (e.stderr || e.message || '').toString().trim().split('\n')[0]; }
  const head = git('rev-parse', 'HEAD');
  let remote = null, ahead = 0, behind = 0;
  try {
    remote = git('rev-parse', 'origin/master');
    [ahead, behind] = git('rev-list', '--left-right', '--count', 'HEAD...origin/master').split(/\s+/).map(Number);
  } catch (e) { fetchError ||= 'no origin/master'; }
  const problems = productionProblems({ branch, changes, head, remote, ahead, behind, fetchError });
  if (problems.length) {
    console.error(`✋ Not ${db ? `migrating the production database '${db}'` : 'deploying to production'}:\n${problems.map((p) => `  • ${p}`).join('\n')}`);
    return 1;
  }
  if (!db) { console.log(`✓ Deploying master ${head.slice(0, 7)} (same as origin/master) to production.`); return 0; }
  if (!process.stdin.isTTY) { console.error(`✋ Not migrating '${db}': needs a terminal to confirm.`); return 1; }
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(migratePrompt(db));
  rl.close();
  if (!confirmsDatabase(answer, db)) { console.error(`✋ Not migrating: you typed '${answer.trim()}', not '${db}'.`); return 1; }
  console.log(`✓ Migrating '${db}' from master ${head.slice(0, 7)} (same as origin/master).`);
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) process.exitCode = await main();
