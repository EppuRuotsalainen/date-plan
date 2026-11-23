#!/usr/bin/env node
// One-time (re-runnable) Telegram setup for the deployed Worker. Run it yourself in a terminal:
//
//   node scripts/telegram-setup.mjs [--env staging] [--url https://dates.<you>.workers.dev]
//
// What it does (the bot token is never written to disk):
//   1. asks for the bot token (hidden input) unless TG_BOT_TOKEN is set in the environment
//   2. checks the token with getMe and prints the bot username (put it in wrangler.jsonc → vars.BOT_USERNAME)
//   3. finds your chat id: you send any message to the bot, the script reads it via getUpdates
//   4. stores TG_BOT_TOKEN, TG_CHAT_ID and a fresh random TG_WEBHOOK_SECRET as Worker secrets (wrangler secret put)
//   5. registers the webhook <url>/tg/webhook with that secret, the commands (/start, /stop, /asetukset, /help),
//      the bot's descriptions and the chat menu button that opens the Mini App
//
// Only the bot's profile (descriptions, default commands, and each linked chat's command menu in its
// member's language, so nobody needs /start), nothing else (no webhook, secrets or chat id):
//
//   node scripts/telegram-setup.mjs --profile [--env staging]
import { execFileSync } from 'node:child_process';
import dns from 'node:dns';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { readConfig } from './lib/config.mjs';

// Prefer IPv4 for api.telegram.org: over IPv6 the calls can time out on some networks
// (the same as NODE_OPTIONS=--dns-result-order=ipv4first, without the flag).
dns.setDefaultResultOrder('ipv4first');

const args = process.argv.slice(2);
const opt = (n) => { const i = args.indexOf(`--${n}`); return i > -1 ? args[i + 1] : null; };
const npx = process.platform === 'win32' ? 'npx.cmd' : 'npx';
const CFG = readConfig(opt('env'));
if (CFG.env) console.log(`Environment: ${CFG.env} (Worker ${CFG.workerName})`);

// The bot's public profile, Finnish (also the default) and English: neutral, no names.
const PROFILE = {
  fi: {
    description: 'Pieni yksityinen sovellus suunnitelmille. Toimii vain kutsulla.',
    short: 'Yksityinen sovellus suunnitelmille, vain kutsulla.',
    commands: [['start', 'Viestit päälle'], ['stop', 'Lopeta viestit'], ['asetukset', 'Muistutukset ja kieli'], ['help', 'Ohje']],
  },
  en: {
    description: 'A small private app for plans. Invite only.',
    short: 'A private app for plans, invite only.',
    commands: [['start', 'Turn messages on'], ['stop', 'Stop messages'], ['settings', 'Reminders and language'], ['help', 'Help']],
  },
};

/** Descriptions and default commands (each linked chat also gets its own command menu from the Worker). */
async function setProfile(tg) {
  for (const [lang, p] of [[null, PROFILE.fi], ['fi', PROFILE.fi], ['en', PROFILE.en]]) {
    const l = lang ? { language_code: lang } : {};
    await tg('setMyDescription', { description: p.description, ...l });
    await tg('setMyShortDescription', { short_description: p.short, ...l });
    await tg('setMyCommands', { commands: p.commands.map(([command, description]) => ({ command, description })), ...l });
  }
  console.log('  ✓ descriptions and commands (fi, en)');
}

/**
 * Each linked chat's own command menu, in that member's language (the Worker sets the same on linking,
 * /start and a language change). Reads the members read-only; prints counts, never chat ids.
 */
async function refreshChatCommands(tg) {
  const out = execFileSync(npx, ['wrangler', 'd1', 'execute', CFG.dbName, '--remote', ...CFG.envArgs, '--json', '--command',
    'SELECT lang, tg_chat_id FROM members WHERE tg_chat_id IS NOT NULL'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
  const rows = JSON.parse(out.slice(out.indexOf('[')))[0].results;
  let ok = 0;
  for (const r of rows) {
    const p = PROFILE[(r.lang || CFG.defaultLang) === 'en' ? 'en' : 'fi'];
    try {
      await tg('setMyCommands', { scope: { type: 'chat', chat_id: r.tg_chat_id }, commands: p.commands.map(([command, description]) => ({ command, description })) });
      ok++;
    } catch (e) { console.log(`  ! one chat's command menu: ${e.message}`); } // e.g. a member who blocked the bot
  }
  console.log(`  ✓ command menus of ${ok}/${rows.length} linked chat(s)`);
}

function appUrl() {
  if (opt('url')) return opt('url').replace(/\/+$/, '');
  if (!CFG.appUrl.startsWith('https://')) { console.error('Set vars.APP_URL (https://…) in wrangler.jsonc or pass --url'); process.exit(1); }
  return CFG.appUrl;
}
function ask(prompt, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) rl._writeToOutput = (s) => { if (s.includes(prompt)) process.stdout.write(s); };
    rl.question(prompt, (a) => { rl.close(); if (hidden) process.stdout.write('\n'); resolve(a.trim()); });
  });
}
const putSecret = (name, value) => {
  execFileSync(npx, ['wrangler', 'secret', 'put', name, ...CFG.envArgs], { input: value, stdio: ['pipe', 'ignore', 'inherit'] });
  console.log(`  ✓ secret ${name} stored`);
};

const profileOnly = args.includes('--profile');
const url = profileOnly ? null : appUrl();
const token = process.env.TG_BOT_TOKEN || await ask('Bot token from @BotFather (input hidden): ', { hidden: true });
if (!/^\d+:[A-Za-z0-9_-]{30,}$/.test(token)) { console.error('That does not look like a bot token.'); process.exit(1); }
const tg = async (method, payload = {}) => {
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload),
  });
  const d = await r.json();
  if (!d.ok) throw new Error(`${method}: ${d.description}`);
  return d.result;
};

const bot = await tg('getMe');
console.log(`\nBot: @${bot.username}`);
if (profileOnly) {
  console.log('Setting the bot\'s profile only (no webhook, secrets or chat id changes)…');
  await setProfile(tg);
  await refreshChatCommands(tg);
  process.exit(0);
}

// Chat id: getUpdates only works while no webhook is set.
await tg('deleteWebhook', { drop_pending_updates: false });
let chatId = process.env.TG_CHAT_ID || opt('chat-id');
if (!chatId) {
  console.log(`\nOpen https://t.me/${bot.username} in Telegram and send it any message (e.g. "hi").`);
  await ask('Press Enter when done… ');
  const updates = await tg('getUpdates', { allowed_updates: ['message'] });
  const last = updates.reverse().find((u) => u.message?.chat?.type === 'private');
  if (!last) { console.error('No private message found. Send a message to the bot and run again.'); process.exit(1); }
  chatId = String(last.message.chat.id);
  console.log(`Your chat id: ${chatId} (${last.message.from.first_name})`);
  await tg('getUpdates', { offset: last.update_id + 1 }); // mark as read
}

const webhookSecret = Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64url');
console.log('\nStoring secrets…');
putSecret('TG_BOT_TOKEN', token);
putSecret('TG_CHAT_ID', chatId);
putSecret('TG_WEBHOOK_SECRET', webhookSecret);

console.log('\nRegistering webhook, commands and menu button…');
await tg('setWebhook', {
  url: `${url}/tg/webhook`,
  secret_token: webhookSecret,
  allowed_updates: ['message', 'callback_query'],
  drop_pending_updates: true,
  max_connections: 5,
});
await setProfile(tg); // descriptions + default commands
await refreshChatCommands(tg); // and each linked chat's own (the Worker keeps them up to date from then on)
// Default label (Finnish); each linked chat gets its own label in the member's language ("Avaa" / "Open").
await tg('setChatMenuButton', { menu_button: { type: 'web_app', text: 'Avaa', web_app: { url: `${url}/?tg=1` } } });
const info = await tg('getWebhookInfo');
console.log(`  ✓ webhook: ${info.url}`);
console.log(`\nDone. Optional: set "BOT_USERNAME": "${bot.username}" in wrangler.jsonc${CFG.env ? ` (env.${CFG.env})` : ''}. The Worker can also look it up itself.`);
console.log('Then create Telegram invites from the app (⚙ → Telegram invite).');
