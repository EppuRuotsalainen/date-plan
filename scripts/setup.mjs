#!/usr/bin/env node
// Create the pair + both members and print their personal links. There is no public create endpoint.
//
//   node scripts/setup.mjs init   --local|--remote [--names "Eppu,Sam"] [--url https://…]
//   node scripts/setup.mjs links  --local|--remote [--url …]            print main links again
//   node scripts/setup.mjs rotate --local|--remote --member Sam        invalidate one member's links
//   node scripts/setup.mjs rotate-secret --remote                       new TOKEN_SECRET: ALL links change
//   add --env staging to any command to target the staging Worker/database
//
// The first name is the admin who creates plans (can_propose=1, is_admin=1).
// Local: TOKEN_SECRET lives in .dev.vars (generated if missing).
// Remote: TOKEN_SECRET is a Worker secret. `init` generates it and stores it with `wrangler secret put`;
// later commands need it in the TOKEN_SECRET env var (or ask you to paste it, hidden).
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, appendFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { signToken, randomId } from '../src/token.js';
import { readConfig } from './lib/config.mjs';

const args = process.argv.slice(2);
const cmd = args[0];
const flag = (name) => args.includes(`--${name}`);
const opt = (name, d) => { const i = args.indexOf(`--${name}`); return i > -1 ? args[i + 1] : d; };
const remote = flag('remote');
if (!['init', 'links', 'rotate', 'rotate-secret'].includes(cmd) || remote === flag('local')) {
  console.error('usage: node scripts/setup.mjs <init|links|rotate|rotate-secret> --local|--remote [options]');
  process.exit(1);
}
const where = remote ? '--remote' : '--local';
const CFG = readConfig(opt('env'));
if (CFG.env) console.log(`Environment: ${CFG.env} (Worker ${CFG.workerName}, database ${CFG.dbName})`);
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

function wrangler(argv, input) {
  return execFileSync(npx, ['wrangler', ...argv], { input, encoding: 'utf8', stdio: [input ? 'pipe' : 'inherit', 'pipe', 'inherit'] });
}
function sql(command) {
  const out = wrangler(['d1', 'execute', CFG.dbName, where, ...CFG.envArgs, '--json', '--command', command]);
  const parsed = JSON.parse(out.slice(out.indexOf('[')));
  return parsed[0]?.results || [];
}
const q = (s) => `'${String(s).replace(/'/g, "''")}'`;

function appUrl() {
  const u = opt('url');
  if (u) return u.replace(/\/+$/, '');
  if (!remote) return 'http://localhost:8787';
  if (!CFG.appUrl) { console.error('Set vars.APP_URL in wrangler.jsonc or pass --url https://…'); process.exit(1); }
  return CFG.appUrl;
}

const DEV_VARS = new URL('../.dev.vars', import.meta.url);
function readDevVar(name) {
  if (!existsSync(DEV_VARS)) return null;
  const m = new RegExp(`^${name}=(.*)$`, 'm').exec(readFileSync(DEV_VARS, 'utf8'));
  return m ? m[1].trim().replace(/^"|"$/g, '') : null;
}
const newSecret = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');

function askHidden(prompt) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    rl._writeToOutput = (s) => { if (s.includes(prompt)) process.stdout.write(s); };
    rl.question(prompt, (a) => { rl.close(); process.stdout.write('\n'); resolve(a.trim()); });
  });
}

async function secret({ create = false } = {}) {
  if (!remote) {
    let s = readDevVar('TOKEN_SECRET');
    if (!s) {
      s = newSecret();
      appendFileSync(DEV_VARS, `${existsSync(DEV_VARS) ? '\n' : ''}TOKEN_SECRET=${s}\n`);
      console.log('Generated TOKEN_SECRET in .dev.vars');
    }
    return s;
  }
  if (process.env.TOKEN_SECRET) return process.env.TOKEN_SECRET;
  if (create) {
    const s = newSecret();
    wrangler(['secret', 'put', 'TOKEN_SECRET', ...CFG.envArgs], s);
    console.log('Stored a new TOKEN_SECRET as a Worker secret.');
    return s;
  }
  return askHidden('Paste TOKEN_SECRET (input hidden): ');
}

async function printLinks(s, members) {
  const base = appUrl();
  console.log('\nPersonal links (keep them private – anyone with a link can act as that person):\n');
  for (const m of members) {
    const tok = await signToken(s, { memberId: m.id, ver: m.token_ver, scope: '*' });
    console.log(`  ${m.name}${m.is_admin ? ' (admin)' : ''}:\n  ${base}/#k=${tok}\n`);
  }
}
const allMembers = () => sql('SELECT id, name, token_ver, is_admin FROM members ORDER BY created_at, is_admin DESC');

if (cmd === 'init') {
  const names = (opt('names', 'Eppu,Sam')).split(',').map((n) => n.trim());
  if (names.length !== 2 || names.some((n) => !/^[\p{L}\p{M} .'-]{1,40}$/u.test(n))) {
    console.error('--names must be two names, e.g. "Eppu,Sam"');
    process.exit(1);
  }
  const existing = sql('SELECT COUNT(*) AS n FROM pairs')[0]?.n || 0;
  if (existing && !flag('force')) {
    console.error('Already initialised. Use `links` to print the links again (or --force to add another pair).');
    process.exit(1);
  }
  const s = await secret({ create: true });
  const now = Date.now();
  const pid = randomId(12), a = randomId(12), b = randomId(12);
  sql(`INSERT INTO pairs (id, tz, created_at) VALUES (${q(pid)}, 'Europe/Helsinki', ${now});
       INSERT INTO members (id, pair_id, name, can_propose, is_admin, created_at) VALUES
         (${q(a)}, ${q(pid)}, ${q(names[0])}, 1, 1, ${now}),
         (${q(b)}, ${q(pid)}, ${q(names[1])}, 0, 0, ${now + 1});`);
  await printLinks(s, [
    { id: a, name: names[0], token_ver: 1, is_admin: 1 },
    { id: b, name: names[1], token_ver: 1, is_admin: 0 },
  ]);
} else if (cmd === 'links') {
  await printLinks(await secret(), allMembers());
} else if (cmd === 'rotate') {
  const name = opt('member');
  const m = allMembers().find((x) => x.name === name);
  if (!m) { console.error(`No member named ${name}`); process.exit(1); }
  sql(`UPDATE members SET token_ver = token_ver + 1 WHERE id = ${q(m.id)}`);
  console.log(`Old links for ${name} no longer work.`);
  await printLinks(await secret(), allMembers().filter((x) => x.id === m.id));
} else if (cmd === 'rotate-secret') {
  if (!remote) {
    const s = newSecret();
    const cur = existsSync(DEV_VARS) ? readFileSync(DEV_VARS, 'utf8') : '';
    writeFileSync(DEV_VARS, /^TOKEN_SECRET=/m.test(cur) ? cur.replace(/^TOKEN_SECRET=.*$/m, `TOKEN_SECRET=${s}`) : cur + `\nTOKEN_SECRET=${s}\n`);
    console.log('Rotated TOKEN_SECRET in .dev.vars (restart wrangler dev).');
    await printLinks(s, allMembers());
  } else {
    const s = newSecret();
    wrangler(['secret', 'put', 'TOKEN_SECRET', ...CFG.envArgs], s);
    console.log('Rotated TOKEN_SECRET. Every old link stopped working.');
    await printLinks(s, allMembers());
  }
}
