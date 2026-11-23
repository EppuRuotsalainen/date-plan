# NEIPAlle?

A tiny, free, self-hosted planner for two. By default a plan is an **invite**: one time (with place and link) and the proposer's own answer buttons ("Kyllä, tulen mukaan!", …), each tagged yes / maybe / no. With auto-confirm on, a yes-tagged answer locks the plan in at once. **+ Lisää kysymys** turns a plan into a poll with several times, activities and custom questions; the other person answers with a few taps (every tap saves instantly), Send makes the answer final and notifies the proposer, who then locks it in. Both see a "Sovittu!" card with an **Add to calendar** button. Telegram handles notifications and, optionally, the whole answering flow (bot DMs, inline buttons, Mini App).

- **Stack:** one Cloudflare Worker (static assets + JSON API + Telegram webhook + cron), Cloudflare D1 (SQLite), and vanilla HTML/CSS/JS with no framework and no build step.
- **Cost:** designed for the Workers **Free** plan with no payment method. Limits fail closed and nothing is ever billed (see [Free-tier limits](#free-tier-limits)).
- **Languages:** Finnish and English for everything: UI, bot messages, notifications and `.ics` files. Strings live in `public/i18n/{fi,en}.json`.

## Layout

```
wrangler.jsonc          Worker config: D1, rate-limit bindings, assets, cron, vars
migrations/             D1 schema (0001_init.sql)
scripts/setup.mjs       create the pair + members, print/rotate links
scripts/telegram-setup.mjs   bot token → secrets, chat id, webhook, commands, menu button
src/                    Worker
  index.js              router (/api/*, /tg/webhook) + cron entry
  token.js auth.js      HMAC link tokens, Telegram initData, rate limiting
  validate.js           hard caps + validation
  plans.js me.js        handlers
  db.js                 all SQL
  cron.js               delayed "updated" notices, "answer by" reminders
  messages.js i18n.js   notification texts
  notify/               notifier interface (telegram.js, ntfy.js)
  telegram/             bot API, webhook, plan/lock-in DMs, invites
public/                 static assets, served by Cloudflare without invoking the Worker
  index.html app.css _headers robots.txt
  icon.svg favicon.ico  app icon (same as the bot avatar); icons/ has PNGs: apple-touch-icon (180), 192, 512
  manifest.webmanifest  app name, colours and icons (for a future PWA)
  img/cheers.svg        the clinking glasses from icon.svg (sent screen)
  fonts/                Bricolage Grotesque (headings only), variable 700–800, Latin-1 subset, OFL licence
  i18n/fi.json en.json  all strings (the Worker imports these too)
  js/                   app, views, shared/ (fmt, ics, i18n, plan helpers shared with the Worker)
test/                   API, security and Telegram tests (node:test, no dependencies) + mock Telegram server
scripts/screenshots/     sample-data screenshots + WCAG AA contrast check (`npm run screenshots`, Playwright)
```

## How access works

- A **pair** has two **members**. Each member has a secret personal link: `https://…/#k=<token>`.
- **Tokens:**
  - The format is `v1.<payload>.<mac>`. The payload is `memberId:token_ver:scope`, and the mac is HMAC-SHA256 with the `TOKEN_SECRET` secret.
  - The token lives in the URL **fragment**, which browsers never send to servers. The app sends it only in the `Authorization` header.
  - The Worker checks the HMAC before touching D1. An invalid token gets a `401` without any database access.
- **Scope:**
  - Main links have scope `*`.
  - **Share** links that the app sends are scoped to a single plan, so a forwarded link exposes only that plan. A page opened with such a link can't show the overview: instead of a back button it shows **Avaa kaikki suunnitelmat**, which opens the bot.
  - **Notices to you:** with your Telegram connected, their **Avaa suunnitelma** opens the Mini App (full access, no token in Telegram). Without it (the `TG_CHAT_ID` fallback chat, as on staging) the button carries your own full-access link, so the plan page has a way back to the overview. That chat is yours; anyone you forward such a notice to gets your access, so connect your Telegram to avoid it.
  - **Calendar files** (`/ics/<token>.ics`): an `i1.…` token per plan and copy (creator / answerer / public card), no member identity, verified before any database read, per-IP rate limited, `no-store` + `noindex`. Member copies include notes and "Seurana …"; the public copy doesn't. Member copies follow the member's link version (**Uusi linkki** for that member revokes them); the public copy is revoked with the card link (**Uusi jakolinkki**). In the app, **Add to calendar** opens the file on iPhone/iPad and Mac Safari, a Google Calendar link on Android (plus **Lataa .ics-tiedosto**), and a small menu elsewhere; in the Mini App links go through `Telegram.WebApp.openLink`. Where another app hands the link to the browser (the Mini App, the bot's URL button), it points to the static landing page `/cal#t=<token>`, which opens `/ics/<token>.ics` in the same tab, so iOS shows the single-event preview instead of "Add Subscription Calendar". The token stays in the fragment until that request, and the page costs no Worker request.
  - **Public card links** (the **Jaa** button on a locked plan, `#c=…`) carry no member identity: a separately signed token (`c1.…`, its own HMAC domain) that opens only that plan's "Sovittu!" card (title, time, place, link, the locked activity, calendar file) via `GET /api/card`, never answers, notes or names. The endpoint is per-IP rate limited and checks the signature before any database read. **⋯ → Uusi jakolinkki** revokes it (the plan's `shareVer` goes up). A cancelled plan's card shows only "Peruttu". Her personal plan link is under **⋯ → Jaa linkki**.
- **Roles are not built into the data model.** Who is the creator and who answers is decided per plan. `members.can_propose` controls who may create plans: in v1 you can and she can't, and v2 can simply turn it on for her.
- **Inside the Telegram Mini App** there is no token at all. Identity comes from Telegram's signed `initData`, which the Worker verifies with HMAC using the bot token and rejects when older than 24 h.
- **Telegram users who aren't members** get one neutral reply to anything they send ("Tämä on yksityinen botti, joka toimii vain kutsulla."), including used or invalid invite codes: no buttons, nothing about members or plans, and nobody is notified. Replies are limited to 3 a minute per user (`RL_TG_STRANGER`). In the Mini App they see the same sentence; every API call is `401`.

## First-time setup

Requirements: Node 20+ and a Cloudflare account (free). If your shell uses nvm, run `source ~/.nvm/nvm.sh` first.

```bash
npm install
npx wrangler login

# 1. Database
npx wrangler d1 create dates                # copy database_id into wrangler.jsonc
npm run db:migrate:remote                   # applies migrations/*.sql

# 2. Deploy once to learn your URL, then set vars.APP_URL in wrangler.jsonc and deploy again
npx wrangler deploy

# 3. Create the pair. This generates TOKEN_SECRET, stores it as a Worker secret and prints both links.
node scripts/setup.mjs init --remote --names "Eppu,Sam"
```

The first name becomes the admin: they create plans and can mint links and invites. **Save both links somewhere private.** Anyone with a link can act as that person. As admin, you can later re-share or rotate either link from **⚙ Settings** in the app.

### D1 migrations

Schema changes go in a new file, `migrations/0002_….sql`. Apply it with `npm run db:migrate:local` and/or `npm run db:migrate:remote`. Wrangler tracks which migrations have run.

### Secrets

| Secret | What | How it's set |
|---|---|---|
| `TOKEN_SECRET` | HMAC key for link tokens (≥ 32 chars) | `setup.mjs init --remote` (or `rotate-secret`) |
| `TG_BOT_TOKEN` | bot token from @BotFather | `telegram-setup.mjs` (hidden prompt, never written to disk) |
| `TG_WEBHOOK_SECRET` | checked against the `X-Telegram-Bot-Api-Secret-Token` header | `telegram-setup.mjs` (random) |
| `TG_CHAT_ID` | your chat id; fallback for admin notices before you link Telegram | `telegram-setup.mjs` |
| `NTFY_TOPIC` | only if `NOTIFIER=ntfy` | `npx wrangler secret put NTFY_TOPIC` |

You can always set or replace any secret by hand with `npx wrangler secret put NAME`. The command prompts for the value.

### Telegram bot, webhook and chat ids

1. In Telegram, talk to **@BotFather** and send `/newbot`. Copy the token.
2. Run the setup script yourself, so the token only ever passes through your terminal:
   ```bash
   node scripts/telegram-setup.mjs
   ```
   The script:
   - checks the token and prints the bot username
   - asks you to message the bot, then reads your **chat id** from that message (`getUpdates`)
   - stores `TG_BOT_TOKEN`, `TG_CHAT_ID` and a fresh `TG_WEBHOOK_SECRET` with `wrangler secret put`
   - registers the webhook `APP_URL/tg/webhook`, the `/start` and `/stop` commands, and the chat menu button that opens the Mini App
3. Optional: put the bot username in `wrangler.jsonc` → `vars.BOT_USERNAME` and deploy. If it's empty, the Worker looks it up once with `getMe`.

You can re-run the script at any time, for example to rotate the webhook secret or after changing `APP_URL`.

### Telegram for her (v1.5)

1. **Opt in:**
   1. In the app, open **⚙ Settings** and tap **Telegram invite** next to her name.
   2. Send her the `t.me/<bot>?start=<code>` link. The code works once and expires after 7 days. A new invite cancels the member's earlier unused ones (Settings shows when the current one expires), and inviting a member who is already connected asks for confirmation, because using it moves the connection to that Telegram account.
   3. When she taps **Start** in Telegram, her Telegram account is linked to her member. That tap counts as her approval.
   4. You then get a Telegram notice ("Sam yhdisti Telegramin") with the number of ready drafts waiting to be sent.
2. **Plans you send** arrive as a DM with an **Open plan** button. It launches the page as a Telegram Mini App, with no browser switch and no token in the link.
3. **Invites** get the proposer's own answer buttons in the chat, one per row (no emoji, so labels keep their width; labels are max 40 characters and shown in full after answering). Older one-time polls (exactly one time slot) keep inline ✅ Yes / ❔ Maybe / ❌ No buttons.
   - Her first tap counts as Send.
   - Later taps count as edits, which give you one delayed "updated" notice.
   - The message updates to show her choice.
   - Plans with more than one question always use the Mini App.
4. **Lock-in:** she gets a DM with the date card and an **Add to calendar** link button to `/ics/<token>.ics`. The Worker serves the file inline (`text/calendar`), so phones open their own add-event view. Without an https `APP_URL` (local dev) the button falls back to sending the file into the chat.
5. **Stopping DMs:** `/stop` turns DMs off and `/start` turns them back on. Her web link always keeps working.
6. **Same for you:** create an invite for yourself. From then on your notices arrive as DMs with an **Open** button (Mini App) instead of a link containing a token.

## Drafts and sending

- **Saving:** the builder only saves. **Tallenna** stores a draft, and nothing is shared or sent.
- **Sending:** a draft is sent only when you tap **Lähetä**, either in the plan view or in the overview's ⋯ menu.
- **Valmis drafts:** mark drafts **valmis** with the switch in the plan view or from the ⋯ menu. **Lähetä kaikki valmiit (N)** in the overview sends all of them at once.
- **Before sending, the app warns you if:**
  - an "answer by" date or any time slot is already in the past;
  - her Telegram isn't connected or she has used `/stop`. You can still send, and the app then offers her web link to share yourself: the plan link for one plan, her main link for several.
- **When sending:** the server drops incomplete rows (empty options, times without a date or start), fills an empty title with the default, and validates strictly. A draft with nothing answerable can't be sent.

## Staging

A separate copy for end-to-end testing: the `dates-staging` Worker, the `dates-staging` D1 database, its own secrets and a Telegram test bot. Same code, deployed with `--env staging`.

```bash
npm run staging:migrate      # wrangler d1 migrations apply dates-staging --remote --env staging
npm run staging:deploy       # wrangler deploy --env staging
npm run staging:setup        # node scripts/setup.mjs init --remote --env staging (pair + links)
npm run staging:telegram     # node scripts/telegram-setup.mjs --env staging (test bot token, hidden prompt)
npm run staging:wipe         # delete all staging data (asks you to type "wipe"; staging only)
```

- **Config:** everything for staging is under `env.staging` in `wrangler.jsonc`.
- **Crons:** staging uses 2 cron triggers, so the account uses 4 of its 5.
- **Limits:** staging and production share the account's free daily limits.
- **Script flags:** `setup.mjs` and `telegram-setup.mjs` accept `--env staging`.

**Playing both roles:** you link your own Telegram to the **Sam** member and use the Eppu web link as yourself. The full step-by-step test script is in [docs/STAGING.md](docs/STAGING.md).

**Wiping:** `npm run staging:wipe` deletes every row in the staging database and keeps the schema. Then run `npm run staging:setup` for a fresh pair and new links. The wipe script refuses to run unless both the environment and the database names contain "staging".

## Local development

```bash
cp .dev.vars.example .dev.vars    # or let setup.mjs create it
npm run db:migrate:local
node scripts/setup.mjs init --local
npx wrangler dev                  # http://localhost:8787
```

For local Telegram testing without a real bot, run the mock Telegram API and point the Worker at it. `.dev.vars` sets `TG_API_BASE=http://127.0.0.1:8789`, which is honoured only for localhost addresses.

```bash
node test/mock-telegram.mjs &
npx wrangler dev --test-scheduled --var TG_BOT_TOKEN:123456:fake-test-token --var BOT_USERNAME:dates_test_bot
npm test     # API, security, cron and Telegram flows
```

**Screenshots:** `npm run screenshots` seeds sample data (Eppu and Sam, made-up plans) into its own database (`.wrangler/screenshots-state`), starts a separate Worker on :8790 (your dev server on :8787 can keep running), takes 390×844 screenshots of every main screen in Finnish, light and dark, runs a WCAG AA contrast check (axe-core) and writes `screenshots/neipalle-screenshots.zip`. `screenshots/` is git-ignored. Needs Playwright's Chromium once: `npx playwright install chromium`.

To trigger the cron jobs locally (with `--test-scheduled`):
- `curl "http://localhost:8787/__scheduled?cron=*/2+*+*+*+*"`
- `curl "http://localhost:8787/__scheduled?cron=0+5+*+*+*"`

## Deploy

```bash
npx wrangler deploy
```

**Custom domain later:**
1. Add a Custom Domain to the Worker in the Cloudflare dashboard.
2. Set `vars.APP_URL` to the new domain and deploy.
3. Re-run `scripts/telegram-setup.mjs` so the webhook and menu button use the new URL.

Old `workers.dev` links keep working as long as `workers_dev` stays `true`.

## Formatting

The description (Kuvaus), option notes and the lock-in note accept a small Markdown subset: `**bold**`, `*italic*` (or `_italic_` at word boundaries, so underscores inside words and URLs are left alone), `~~strikethrough~~`, `[text](https://…)`, bare `https://` links, line breaks and `- ` list items. Nothing else. One parser (`public/js/shared/richtext.js`, no dependency) turns the text into a small tree of allowed nodes; the web app and Mini App build DOM nodes from it (no HTML strings), Telegram messages get `<b>`, `<i>`, `<s>` and `<a href>` only (escaped, link previews off), and `.ics` / Google Calendar get plain text with links as "text (url)". Only https links are recognised. Caps count the visible text (markers and link URLs don't count; the raw text may be up to 3× the cap), and a Telegram message that could ever exceed 4096 characters is sent as shortened plain text instead. Titles, button labels and her free-text answers stay plain. The builder has a B / I / link toolbar above Kuvaus (on phones it floats just above the keyboard while the field has focus) and a **Kirjoita / Esikatsele** toggle; Ctrl/Cmd+B, I and K work in every formatted field (description, option notes, lock-in note) and nowhere else.

## Observability

- **Delivery per plan** (your plan view): "Lähetetty Telegramiin tänään klo 23.16", or "Ei mennyt perille…" / "Ei lähetetty Telegramiin…" with the share-link button next to it. Stored on her answer row (`responses.dm_status`, `dm_at`); plans sent earlier fall back to the stored bot message. If Telegram reports that she blocked the bot, her messages are turned off (`members.tg_blocked_at`), Settings shows "Botti estetty: käytä verkkolinkkiä" and the send dialog offers the web link. Her next `/start` clears it.
- **"Avattu"** (`plan_views`): first and last time each member opened each plan (Mini App or web link), written at most every 5 minutes (your first look after she answers always counts; the plan view's 20 s background refresh never does). You see "Sam avasi suunnitelman …" in the plan view and "Avattu … / Ei vielä avattu" in the overview; she sees "Eppu näki vastauksesi …" once you've opened the plan after her answer.
- **Workers Logs** (production and staging, Free plan: 200k events/day, kept 3 days, never billed): only our own JSON lines from `src/log.js`: event type, plan/member ids and outcomes (`publish`, `dm`, `notify`, `send`, `save`, `confirm`, `open`, `tg_message`, `tg_tap`, `tg_linked`, `tg_blocked`, `tg_api_error`, `error`). Never URLs, tokens, plan text, answers or names; Telegram errors are fixed codes, and error messages are scrubbed. Request (invocation) logs are off because request paths can carry tokens. Read them in the dashboard (Workers → dates → Logs) or live with `npx wrangler tail` (`--env staging` for staging); `wrangler tail` itself also prints request URLs on your own screen, so don't paste its raw output anywhere.

## Notifications

- **When I get notified:**
  - **Send:** immediately. A second Send within a minute is merged into one notice.
  - **Edits after Send:** status becomes **updated**, and one notice goes out after about 2 minutes without further edits. Each edit pushes it back. The 2-minute cron delivers it, so the real delay is 2–4 minutes.
  - **"Answer by" passed with no answer:** a daily cron at **05:00 UTC** sends a reminder. Cron runs in UTC, so that is **07:00 Helsinki in winter and 08:00 in summer (DST)**.
- **Switching to ntfy.sh:**
  1. Set `vars.NOTIFIER` to `"ntfy"`.
  2. Run `npx wrangler secret put NTFY_TOPIC` with a long random topic name.
  3. Subscribe to that topic in the ntfy app.

  Everything goes through `src/notify/index.js`, so nothing else changes.

## Rotating tokens

| What | How |
|---|---|
| One member's links (main + plan links) | App: **⚙ Settings → New link** (admin), or `node scripts/setup.mjs rotate --remote --member Sam`. This bumps `members.token_ver`. |
| Everyone's links at once | `node scripts/setup.mjs rotate-secret --remote`. This sets a new `TOKEN_SECRET` and prints new links. |
| Webhook secret | Re-run `node scripts/telegram-setup.mjs`. |
| Bot token | In @BotFather, use `/revoke`, then re-run `telegram-setup.mjs`. |

Mini App sessions aren't tokens: they rely on the bot token and Telegram's signature. To unlink someone's Telegram, tap **/stop** in the bot, or run `UPDATE members SET tg_user_id = NULL, tg_chat_id = NULL, tg_dm = 0 WHERE name = 'Sam'` via `wrangler d1 execute dates --remote --command "…"`.

## Free-tier limits

| Resource | Free plan | What this app uses |
|---|---|---|
| Worker requests | 100,000 / day | API calls only. Pages, JS, CSS and i18n are **static assets, which are free and unlimited** and never invoke the Worker. The creator view polls every 20 s only while visible, and the 2-minute cron runs about 720 times a day. |
| Worker CPU | 10 ms / request | HMAC checks and JSON take well under 1 ms. |
| D1 reads | 5 M rows / day | A request reads a few rows. The idle cron reads ~0 rows thanks to partial indexes. |
| D1 writes | 100 k rows / day | One row per autosave: a plan is one JSON document and an answer set is one row. Saves are debounced. |
| D1 storage | 5 GB | Kilobytes. |
| Cron Triggers | 5 per account | 2. |

**What happens when a limit is hit:** on the Free plan, Cloudflare stops serving the Worker or D1 until the daily reset at 00:00 UTC. API calls then fail with an error, and the app shows "The app is taking a break, try again later". Static pages still load. There is no payment method, so **nothing can ever be billed**.

**Abuse protection:**
- **Request caps:**
  - Bodies are capped at 16 KB, enforced while streaming.
  - Plans are capped at 10 questions, 12 options per question and 14 time slots, plus text-length limits (`public/js/shared/plan.js → LIMITS`).
  - A pair can have at most 300 plans.
- **Rate limiting (Workers Rate Limiting binding):**
  - 120 requests/min per member.
  - 20 failed-auth requests/min per IP. Invalid tokens never reach D1.
  - The binding works on the Free plan; this was verified on the first deploy. Enforcement is approximate: counters are cached per Cloudflare location, so a sudden burst can get a few hundred requests through before 429s start. The daily request cap is the hard backstop.
- **Headers:** responses send `Referrer-Policy: no-referrer`, a strict CSP, `X-Robots-Tag: noindex`, plus `noindex` meta tags and `robots.txt`.

## Ready for v2

Nothing here needs a rewrite:
- **Proposing back:** set `can_propose = 1` for her. Answers are stored per `(plan, member)`, and notices go to whoever created the plan.
- **Swipe game:** add tables `decks`, `cards`, `swipe_sessions`, plus swipes stored as one JSON row per member per session. Results stay hidden until both members have finished. The same auth works in the Mini App, and starter decks can sit next to `i18n/`.
- **Favorites:** a `favorites` table. The builder copies favorites into plan options.
- **Weather:** the browser calls Open-Meteo directly, with coordinates in `pairs.settings`. Add `connect-src https://api.open-meteo.com` to `_headers`.
- **History:** use the `plans_history` partial index on `confirmed_start`.
- **PWA:** add a manifest and a service worker that caches the shell and never caches `/api`.
