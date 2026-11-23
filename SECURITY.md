# Security

NEIPAlle? is a private app for two people. This file describes how access works, how to rotate credentials and where secrets live.

## Reporting

Please report a vulnerability privately to the repository owner (for example via a private GitHub security advisory on this repository), not in a public issue.

## Credentials and tokens

All link-style tokens are HMAC-SHA256 signed with the `TOKEN_SECRET` Worker secret, each kind with its own prefix and MAC domain, so one kind can never be accepted as another. Every token is checked (format, then HMAC) **before** any database access; invalid ones are rejected without touching D1.

| Kind | Looks like | Grants | Revoked by |
|---|---|---|---|
| Member link | `#k=v1.<memberId:token_ver:*>.<mac>` | full access as that member | **Uusi linkki** (bumps `members.token_ver`) |
| Plan link (share) | `#k=v1.<memberId:token_ver:planId>.<mac>&p=…` | that member, that one plan only | as above |
| Public card | `#c=c1.<planId:shareVer>.<mac>` | read-only "Sovittu!" card of one plan (no names, notes or answers) | **⋯ → Uusi jakolinkki** (bumps the plan's `shareVer`) |
| Calendar file | `/ics/i1.<planId:ver:kind>.<mac>.ics` | one plan's `.ics`, creator / answerer / public copy | member copies: **Uusi linkki** for that member; public copy: **Uusi jakolinkki** |
| Telegram Mini App | Telegram `initData` (no token) | the member linked to that Telegram account | `/stop`, unlinking, or rotating the bot token |
| Telegram webhook | `X-Telegram-Bot-Api-Secret-Token` header | delivering bot updates | re-running `telegram-setup.mjs` |

- **Link tokens live in the URL fragment** (`#…`), which browsers never send to servers; the app sends them only in the `Authorization` header (calendar tokens are in the path because a browser must fetch the file directly; they grant only that one file).
- **Telegram:** `initData` is verified with the bot token and rejected when older than 24 hours. Bot messages carry no member tokens when the member uses the Mini App. Non-members get one neutral, rate-limited reply.
- **One-time invites** (`t.me/<bot>?start=<code>`): only the SHA-256 of the code is stored; valid 7 days, one use, and a new invite cancels the member's earlier unused ones.

### Rotation

| What | How |
|---|---|
| One member's links | **⚙ Asetukset → Uusi linkki** or `node scripts/setup.mjs rotate --remote --member <name>` |
| A plan's public card (and its calendar copy) | **⋯ → Uusi jakolinkki** |
| Every token at once | `node scripts/setup.mjs rotate-secret --remote` (new `TOKEN_SECRET`; prints new links) |
| Webhook secret | `node scripts/telegram-setup.mjs` |
| Bot token | @BotFather `/revoke`, then `node scripts/telegram-setup.mjs` |

## Secrets

- **Where:** Cloudflare Worker secrets (`wrangler secret put`), separately for production and staging (`--env staging`): `TOKEN_SECRET`, `TG_BOT_TOKEN`, `TG_WEBHOOK_SECRET`, `TG_CHAT_ID`, optionally `HC_PING_URL` (production) and `NTFY_TOPIC`.
- **Never in files:** the bot token is entered at a hidden prompt and only ever passed to `wrangler secret put`. Nothing secret is committed; `.dev.vars` (local development values) is git-ignored, and `.dev.vars.example` holds placeholders only. CI generates throwaway values for each run.
- **Logs** (`src/log.js`) contain event types, ids and fixed outcome codes only, never URLs, tokens, plan text, answers or names; request logs are off.

## Other protections

- Strict Content-Security-Policy (no inline scripts or styles), `Referrer-Policy: no-referrer`, `X-Content-Type-Options: nosniff`, `noindex` everywhere.
- Formatted text is parsed into a fixed set of nodes and every renderer escapes text itself; only https links with a real host are linked.
- Rate limiting per member, per IP for failed logins and public endpoints, and for Telegram non-members; body size and content caps; at most 300 plans per pair.
- No payment method on the Cloudflare account: hitting one of the account's daily limits pauses the app until the daily reset and can never cost money.
