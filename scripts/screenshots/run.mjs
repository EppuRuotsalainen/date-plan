#!/usr/bin/env node
// npm run screenshots
//
// Fresh sample data on an isolated local Worker, screenshots of every main screen (390x844,
// light + dark), a WCAG AA contrast check, and screenshots/neipalle-screenshots.zip.
//   npm run screenshots                 Finnish → screenshots/
//   npm run screenshots -- --lang en    English → screenshots/en/ (neipalle-screenshots-en.zip)
//
// - Own database in .wrangler/screenshots-state (recreated each run; your local dev data is untouched)
// - Worker on :8790 (your `wrangler dev` on :8787 can keep running), mock Telegram on :8789
// - Only sample members/plans: no real tokens or personal links end up in the images
// - Needs .dev.vars (TOKEN_SECRET) and Playwright's Chromium (`npx playwright install chromium` once)
// - Mini App screens load telegram-web-app.js from telegram.org (network needed)
import { spawn, execFileSync } from 'node:child_process';
import { rmSync, readdirSync, existsSync, renameSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConnection } from 'node:net';

const ROOT = new URL('../..', import.meta.url).pathname;
const STATE = join(ROOT, '.wrangler', 'screenshots-state');
const LANG = process.argv.includes('--lang') ? process.argv[process.argv.indexOf('--lang') + 1] : 'fi';
if (!['fi', 'en'].includes(LANG)) { console.error('Usage: npm run screenshots [-- --lang fi|en]'); process.exit(2); }
const OUT = LANG === 'en' ? join(ROOT, 'screenshots', 'en') : join(ROOT, 'screenshots');
const PORT = 8790, MOCK_PORT = 8789;
const BASE = `http://localhost:${PORT}`;
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const portOpen = (port) => new Promise((resolve) => {
  const s = createConnection({ port, host: '127.0.0.1' }, () => { s.destroy(); resolve(true); });
  s.on('error', () => resolve(false));
});
const wrangler = (args) => execFileSync(npx, ['wrangler', ...args], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'] });
const node = (script, env = {}) => new Promise((resolve) => {
  const p = spawn(process.execPath, [join(ROOT, 'scripts/screenshots', script)], { cwd: ROOT, stdio: 'inherit', env: { ...process.env, ...env } });
  p.on('exit', (code) => resolve(code));
});

const children = [];
function cleanup() {
  for (const c of children) { try { process.kill(-c.pid, 'SIGTERM'); } catch { /* already gone */ } }
}
process.on('SIGINT', () => { cleanup(); process.exit(130); });

if (await portOpen(PORT)) {
  console.error(`Port ${PORT} is already in use (a previous screenshot server?). Stop it and try again.`);
  process.exit(1);
}

console.log('1/5 fresh sample database');
rmSync(STATE, { recursive: true, force: true });
wrangler(['d1', 'migrations', 'apply', 'dates', '--local', '--persist-to', STATE]);
const now = Date.now();
wrangler(['d1', 'execute', 'dates', '--local', '--persist-to', STATE, '--command',
  `INSERT INTO pairs (id, tz, created_at) VALUES ('pairSample01', 'Europe/Helsinki', ${now});
   INSERT INTO members (id, pair_id, name, lang, can_propose, is_admin, tg_user_id, tg_chat_id, tg_dm, tg_linked_at, created_at) VALUES
     ('eppuSample01', 'pairSample01', 'Alex', '${LANG}', 1, 1, NULL, NULL, 0, NULL, ${now}),
     ('samSample01', 'pairSample01', 'Sam', ${LANG === 'en' ? "'en'" : 'NULL'}, 0, 0, 7001, 7001, 1, ${now}, ${now + 1});`]);

console.log('2/5 starting the screenshot Worker on :' + PORT);
if (!(await portOpen(MOCK_PORT))) {
  children.push(spawn(process.execPath, [join(ROOT, 'test/mock-telegram.mjs')], { cwd: ROOT, stdio: 'ignore', detached: true }));
}
const worker = spawn(npx, ['wrangler', 'dev', '--port', String(PORT), '--inspector-port', '9231', '--persist-to', STATE,
  '--var', 'TG_BOT_TOKEN:123456:fake-test-token', '--var', `APP_URL:${BASE}`, '--var', `TG_API_BASE:http://127.0.0.1:${MOCK_PORT}`],
{ cwd: ROOT, stdio: 'ignore', detached: true });
children.push(worker);

let exitCode = 0;
try {
  let up = false;
  for (let i = 0; i < 90 && !up; i++) {
    try { up = (await fetch(BASE + '/')).ok; } catch { /* not yet */ }
    if (!up) await new Promise((r) => setTimeout(r, 1000));
  }
  if (!up) throw new Error(`the Worker on :${PORT} did not start (old screenshots kept)`);

  console.log('3/5 screenshots');
  mkdirSync(OUT, { recursive: true });
  for (const f of readdirSync(OUT)) if (f.endsWith('.png')) rmSync(join(OUT, f)); // only once the server is up
  if (await node('shots.mjs', { STATE, SHOTS_BASE: BASE, SHOTS_LANG: LANG, SHOTS_OUT: OUT }) !== 0) throw new Error('screenshots failed');

  console.log('4/5 contrast check (WCAG AA)');
  if (await node('contrast.mjs', { SHOTS_BASE: BASE, SHOTS_LANG: LANG }) !== 0) exitCode = 1;

  console.log('5/5 zip');
  const pngs = readdirSync(OUT).filter((f) => f.endsWith('.png')).sort();
  const tmpZip = join(tmpdir(), `neipalle-screenshots-${process.pid}.zip`); // built outside the folder it zips
  try {
    execFileSync('zip', ['-q', '-9', tmpZip, ...pngs], { cwd: OUT });
    renameSync(tmpZip, join(OUT, `neipalle-screenshots${LANG === 'en' ? '-en' : ''}.zip`));
    console.log(`${pngs.length} screenshots → ${OUT.slice(ROOT.length)}/neipalle-screenshots${LANG === 'en' ? '-en' : ''}.zip`);
  } catch {
    if (existsSync(tmpZip)) rmSync(tmpZip);
    console.log(`${pngs.length} screenshots in screenshots/ (no zip: the \`zip\` command isn't available)`);
  }
} catch (e) {
  console.error(e.message);
  exitCode = 1;
} finally {
  cleanup();
}
process.exit(exitCode);
