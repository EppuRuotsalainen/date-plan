# NEIPAlle?

[![tests](https://github.com/EppuRuotsalainen/date-plan/actions/workflows/test.yml/badge.svg)](https://github.com/EppuRuotsalainen/date-plan/actions/workflows/test.yml)
![neipalle-prod](https://healthchecks.io/b/2/12837428-4959-444f-bfa0-f4aa268494a2.svg)

A tiny, self-hosted planner for two, with Telegram built in. One person proposes ("Leffaan perjantaina?"), the other answers with a tap, and the plan ends as a **"Sovittu!"** card with an **Add to calendar** button.

- **Stack:** one Cloudflare Worker (static assets + JSON API + Telegram webhook + cron), Cloudflare D1 (SQLite), and vanilla HTML/CSS/JS with no framework and no build step.
- **Limits:** sized to stay well within Cloudflare's daily request and database limits, and fails closed if one is reached (see [Platform limits](#platform-limits)).
- **Languages:** Finnish and English everywhere (UI, bot messages, notifications, calendar files). Strings live in `public/i18n/{fi,en}.json`.
- **Status:** live with two users since November 2026. v1.0.0 (2026-11-23) is the only tagged release; [CHANGELOG.md](CHANGELOG.md) lists everything since.
- **Case study:** [eppuruotsalainen.com/projects/neipalle/](https://eppuruotsalainen.com/projects/neipalle/), the story behind it with more screenshots.

| Overview | Builder (invite) | Sam's view |
|---|---|---|
| ![My overview](docs/screenshots/overview-light.png) | ![Builder](docs/screenshots/builder-invite-dark.png) | ![Sam's invite](docs/screenshots/sam-invite-light.png) |
| **Mini App** | **Sovittu! (mine)** | **Sovittu! (Sam's)** |
| ![Mini App](docs/screenshots/miniapp-invite-dark.png) | ![Date card](docs/screenshots/date-card-light.png) | ![Date card, Sam's side](docs/screenshots/date-card-sam-dark.png) |

## Features

**Plans**
- **Invites** (the default): one time (date, start, optional end), place and link, plus the proposer's own answer buttons ("Kyllä, tulen mukaan!", …), each tagged yes / maybe / no, with presets. With auto-confirm on, a yes-tagged answer locks the plan in at once.
- **Polls:** **+ Lisää kysymys** turns a plan into several times, activities and custom questions. Place and link are set once for all times, with per-time exceptions.
- **Formatting** in descriptions and notes: `**bold**`, `*italic*`, `~~strike~~`, `[links](https://…)`, lists. See [Formatting](#formatting).
- **Drafts:** the builder only saves; a plan is sent when you tap **Lähetä** (or **Lähetä kaikki valmiit** for every draft marked ready), with warnings for past dates and unreachable Telegram.

**Answering**
- In the browser (personal link), in the **Telegram Mini App**, or straight from the chat (invite buttons).
- A progress line ("Vastaamatta: 2 aikaa ja 1 kysymys", tap to jump), a check before sending with gaps, and autosave on every tap. Edits after sending notify the proposer once, a couple of minutes later.
- **Her own suggestions** where the plan allows another answer: up to 3 times ("Joku muu aika?", the same date / start / end picker as the builder) with an optional note, and up to 3 own options per question ("Oma ehdotus", label plus place, link and note). They are stored in her answers, shown to the proposer as "{name} ehdotti" and listed in notices ("💡 Sam ehdotti: la 6.12. klo 18.00"). An invite that allows another time gets an **Ehdota muuta aikaa** button in Telegram that opens the Mini App there.

**Lock-in and calendar**
- The proposer locks in a time (and activity and note), one of theirs or one she suggested; she gets "🍻 Sovittu!" in Telegram. Rescheduling and cancelling update the same calendar event.
- **Reminders in Telegram** ("⏰ Huomenna: …", "⏰ Tänään: …", "⏰ 2 tunnin päästä: …", the time on a 🗓 line): up to two per plan (the evening before at 18, the same morning at 9, 2 h or 1 h before; by default the same morning at 9), for both or one of you, set in the builder and changeable after lock-in (**Muuta**). Each member's own on/off and default timing are in ⚙ Asetukset, and their "off" always wins. The answering member gets a **Muistutukset** card under their "Sovittu!" card: their upcoming reminders (or why none) and **Muistuta minua** for that plan. Sent once, never late; the plan view shows what is scheduled and sent.
- Locking in a time she answered Maybe or No asks first. When she said no to every time and suggested none, the lock-in is replaced by **Ehdota toista aikaa** (the plan as a new draft, time cleared) and **Sulje suunnitelma** ("Ei käynyt", nothing sent). Open plans whose times have all passed become "Vanhentunut" with the daily cron.
- **Add to calendar:** the Worker serves the `.ics` file (`/ics/<token>.ics`), so phones show their own add-event view; Android gets a Google Calendar link; links handed over by Telegram go through a static landing page (`/cal`).
- **Public card links** share a read-only "Sovittu!" card with anyone, revocable, without names, notes or answers.

**Telegram**
- One-time invites connect each member's Telegram; plans, answers and lock-ins arrive as DMs with Mini App buttons. **The chats follow the plan:** every bot message is recorded per plan, and when a plan is locked in, rescheduled, cancelled, deleted, closed or expired, out-of-date messages are deleted (or, past Telegram's 48 h limit, edited to a short neutral line without buttons); only the newest "Sovittu" / "Uusi aika" / "Peruttu" stays, reminders go once the plan has ended. `/stop` and `/start` turn DMs off and on; `/asetukset` (`/settings`) opens ⚙ Asetukset in the Mini App.
- Non-members get one neutral, rate-limited reply and nothing else.

**Observability**
- Per plan: whether the Telegram message went through ("Lähetetty Telegramiin tänään klo 23.16" / "Ei mennyt perille"), and when she opened it ("Sam avasi suunnitelman …"); she sees when you opened her answer. A blocked bot turns her messages off and offers the web link instead.
- Privacy-safe Workers Logs and a [Healthchecks.io](https://healthchecks.io) ping from the cron.

Coming next: [ROADMAP.md](ROADMAP.md).

## Architecture

![NEIPAlle? architecture: browser and Telegram Mini App call one Cloudflare Worker (static assets, API, card, calendar files, Telegram webhook, cron) backed by D1, with Workers Logs and a Healthchecks.io ping](docs/neipalle-architecture.png)

<details>
<summary>Diagram as text</summary>

```mermaid
flowchart LR
  subgraph clients["People"]
    browser["Browser<br/>personal link"]
    miniapp["Telegram Mini App<br/>(signed initData)"]
    chat["Telegram chat<br/>DMs and buttons"]
  end
  assets["Static assets<br/>public/ (served without the Worker)"]
  worker["Cloudflare Worker<br/>src/index.js"]
  d1[("D1 (SQLite)<br/>pairs, members, plans,<br/>responses, plan_views, …")]
  tgapi["Telegram Bot API"]
  cron["Cron Triggers<br/>every 2 min · 05:00 UTC"]
  hc["Healthchecks.io"]
  logs["Workers Logs"]

  browser -->|"pages, JS, CSS"| assets
  miniapp -->|"pages, JS, CSS"| assets
  browser -->|"/api/* (Bearer token)"| worker
  miniapp -->|"/api/* (initData)"| worker
  browser -->|"/api/card, /ics/(token).ics"| worker
  tgapi -->|"webhook /tg/webhook (secret header)"| worker
  worker -->|"sendMessage, edit, menu button"| tgapi
  tgapi --> chat
  worker <--> d1
  cron --> worker
  worker -->|"ping (HC_PING_URL)"| hc
  worker -.->|"JSON event lines"| logs
```

</details>

- **Static assets** (the app shell, `/cal`, icons, i18n) are served by Cloudflare directly and never invoke the Worker. Only `/api/*`, `/ics/*` and `/tg/webhook` reach it.
- **The Worker** checks every credential (HMAC link token, Telegram `initData`, card/calendar token, webhook secret) before touching D1, then reads or writes a few rows.
- **Cron:** every 2 minutes delivers delayed "updated" notices and due reminders, and pings Healthchecks; at 05:00 UTC it marks open plans whose times have all passed as "Vanhentunut" (no messages) and sends "answer by" reminders.
- **Telegram:** the Worker calls the Bot API to send and edit messages; Telegram calls the webhook for `/start`, `/stop`, `/asetukset`, `/help`, invite codes and button taps.

## Layout

```
wrangler.jsonc               Worker config: D1, rate-limit bindings, assets, cron, vars, logs, env.staging
migrations/                  D1 schema: 0001 init, 0002 ready flag, 0003 observability
scripts/
  setup.mjs                  create the pair + members, print/rotate links
  telegram-setup.mjs         bot token → secrets, chat id, webhook, commands, menu button
  wipe-staging.mjs           empty the staging database
  screenshots/               sample-data screenshots + WCAG AA contrast check (Playwright)
src/                         Worker
  index.js                   router (/api/*, /ics/*, /tg/webhook) + cron entry
  token.js auth.js           HMAC tokens (member, card, calendar), Telegram initData, rate limiting
  validate.js                hard caps + validation (visible-length caps for formatted text)
  plans.js me.js card.js     handlers (plans, answers, lock-in, settings, public card)
  ics.js                     calendar files (/ics/<token>.ics)
  db.js                      all SQL
  cron.js healthcheck.js     delayed notices, reminders, Healthchecks ping
  messages.js i18n.js        notification texts
  log.js                     privacy-safe structured logs
  notify/                    notifier interface (telegram.js, ntfy.js)
  telegram/                  Bot API client, webhook, plan/lock-in DMs, invites, delivery outcome
public/                      static assets, served by Cloudflare without invoking the Worker
  index.html cal.html        the app, and the calendar landing page
  app.css _headers robots.txt manifest.webmanifest
  icon.svg favicon.ico icons/ img/   app icon (also the bot avatar), PNG icons, illustrations
  fonts/                     Bricolage Grotesque (headings), Latin-1 subset, OFL licence
  i18n/fi.json en.json       all strings (the Worker imports these too)
  js/                        app, views, rich text, calendar buttons, keyboard handling
    shared/                  code shared with the Worker: fmt, ics, i18n, plan helpers, richtext parser
test/                        node:test suites (API, security, Telegram, cards, calendar, formatting, paste in a browser, …)
                             + mock Telegram API
docs/STAGING.md              step-by-step end-to-end test script for staging
docs/screenshots/            screenshots for this README
```

## How access works

- A **pair** has two **members**. Each member has a secret personal link: `https://…/#k=<token>`.
- **Tokens** are `v1.<payload>.<mac>`: the payload is `memberId:token_ver:scope`, the MAC is HMAC-SHA256 with the `TOKEN_SECRET` secret. The token lives in the URL **fragment**, which browsers never send to servers; the app sends it only in the `Authorization` header. The Worker checks the HMAC before touching D1, so an invalid token gets a `401` without any database access.
- **Scope:** main links have scope `*`. **Share** links the app sends are scoped to one plan, so a forwarded link exposes only that plan; a page opened with one shows **Avaa kaikki suunnitelmat** (to the bot) instead of a back button.
- **Inside the Telegram Mini App** there is no token at all. Identity comes from Telegram's signed `initData`, verified with the bot token and rejected when older than 24 h.
- **Notices to you:** with your Telegram connected, **Avaa suunnitelma** opens the Mini App (full access, no token in Telegram). Without it (the `TG_CHAT_ID` fallback chat, as on staging) the button carries your own full-access link, so the plan page has a way back to the overview. Anyone you forward such a notice to gets your access, so connect your Telegram.
- **Public card links** (`#c=c1.…`, the **Jaa** button on a locked plan) have no member identity and their own HMAC domain. They open only that plan's "Sovittu!" card via `GET /api/card` (title, time, place, link, locked activity, calendar file), never answers, notes or names. **⋯ → Uusi jakolinkki** revokes them.
- **Calendar files** (`/ics/i1.….ics`): one token per plan and copy (creator / answerer / public card), no member identity, verified before any database read, per-IP rate limited, `no-store`. Member copies include notes and "Seurana …" and follow the member's link version; the public copy is revoked with the card link. Where Telegram hands a link to the browser, it points to the static `/cal#t=<token>` page, which opens the `.ics` in the same tab (so iOS shows a single event, not "Add Subscription Calendar").
- **Roles aren't in the data model.** Creator and answerer are decided per plan; `members.can_propose` controls who may create plans.
- **Telegram users who aren't members** get one neutral reply ("Tämä on yksityinen botti, joka toimii vain kutsulla."), including for used or invalid invite codes: no buttons, nothing about members or plans, nobody notified, at most 3 replies a minute per user.

More in [SECURITY.md](SECURITY.md).

## First-time setup

Requirements: **Node 22 LTS or newer** and a Cloudflare account. If your shell uses nvm, run `source ~/.nvm/nvm.sh` first.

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

The first name becomes the admin: they create plans and can mint links and invites. **Save both links somewhere private.** Anyone with a link can act as that person. You can later re-share or rotate either link from **⚙ Asetukset** in the app.

### D1 migrations

Schema changes go in a new file, e.g. `migrations/0004_….sql`. Apply it with `npm run db:migrate:local` and/or `npm run db:migrate:remote` (staging: `npm run staging:migrate`) **before** deploying code that uses it. Keep migrations additive so the running code keeps working in between. Wrangler tracks which ones have run.

### Secrets

| Secret | What | How it's set |
|---|---|---|
| `TOKEN_SECRET` | HMAC key for all link, card and calendar tokens (≥ 32 chars) | `setup.mjs init --remote` (or `rotate-secret`) |
| `TG_BOT_TOKEN` | bot token from @BotFather | `telegram-setup.mjs` (hidden prompt, never written to disk) |
| `TG_WEBHOOK_SECRET` | checked against the `X-Telegram-Bot-Api-Secret-Token` header | `telegram-setup.mjs` (random) |
| `TG_CHAT_ID` | your chat id; fallback for admin notices before you connect Telegram | `telegram-setup.mjs` |
| `HC_PING_URL` | Healthchecks.io ping URL (production only, optional) | `npx wrangler secret put HC_PING_URL` |
| `NTFY_TOPIC` | only if `NOTIFIER=ntfy` | `npx wrangler secret put NTFY_TOPIC` |

Set or replace any secret with `npx wrangler secret put NAME` (add `--env staging` for staging); the command prompts for the value.

### Telegram bot, webhook and chat ids

1. In Telegram, talk to **@BotFather** and send `/newbot`. Copy the token.
2. Run the setup script yourself, so the token only ever passes through your terminal:
   ```bash
   node scripts/telegram-setup.mjs
   ```
   It checks the token, reads your **chat id** from a message you send the bot, stores `TG_BOT_TOKEN`, `TG_CHAT_ID` and a fresh `TG_WEBHOOK_SECRET` as secrets, and registers the webhook `APP_URL/tg/webhook`, the commands (`/start`, `/stop`, `/asetukset`, `/help`) and the menu button. To update only the bot's profile later (descriptions, default commands and every linked chat's command menu in its member's language, so nobody needs `/start`; no webhook, secrets or chat id), run `node scripts/telegram-setup.mjs --profile` (add `--env staging` for the test bot). Each linked chat also gets the command menu in its member's language from the Worker (on linking, `/start` and a language change).
3. Optional: put the bot username in `wrangler.jsonc` → `vars.BOT_USERNAME`. If it's empty, the Worker looks it up once with `getMe`.

Re-run the script at any time, e.g. to rotate the webhook secret or after changing `APP_URL`.

### Connecting Telegram

1. **⚙ Asetukset → Telegram-kutsu** next to a member gives a one-time `t.me/<bot>?start=<code>` link, valid 7 days. A new invite cancels that member's earlier unused ones; Settings shows when the current one expires. Inviting a member who is already connected asks first (using it moves the connection to that Telegram account).
2. Tapping **Start** links that Telegram account to the member. You get "Sam yhdisti Telegramin" with the number of ready drafts.
3. **Plans** then arrive as DMs: invites with their own answer buttons (one per row; her first tap counts as Send), polls with an **Avaa** (Mini App) button. **Lock-ins** come with **Lisää kalenteriin**.
4. `/stop` turns DMs off and `/start` back on; her web link always keeps working.
5. Connect your own Telegram the same way, so your notices open the Mini App instead of carrying a link.

## Drafts and sending

- **Saving:** the builder only saves. **Tallenna** stores a draft; nothing is shared or sent.
- **Sending:** **Lähetä** in the plan view or the overview's ⋯ menu. Drafts marked **valmis** can all be sent with **Lähetä kaikki valmiit (N)**.
- **Before sending** the app warns about past dates and times, and about a member whose Telegram isn't connected, is paused (`/stop`) or blocked the bot; you can then send and share the web link yourself.
- **On send** the server drops incomplete rows, fills an empty title with the default and validates strictly.

## Formatting

The description (Kuvaus), option notes and the lock-in note accept a small Markdown subset: `**bold**`, `*italic*` (or `_italic_` at word boundaries, so underscores inside words and URLs are left alone), `~~strikethrough~~`, `[text](https://…)`, bare `https://` links, line breaks and `- ` list items. Nothing else.

- **One parser** (`public/js/shared/richtext.js`, no dependency) turns the text into a tree of allowed nodes. The web app and Mini App build DOM nodes from it (no HTML strings), Telegram messages get `<b>`, `<i>`, `<s>` and `<a href>` only (escaped, link previews off), and calendar files get plain text with links as "text (url)".
- **Links** need a valid https URL with a real host; anything else stays text.
- **Caps** count the visible text (markers and link URLs don't count; the raw text may be up to 3× the cap). A Telegram message that could ever exceed 4096 characters is sent as shortened plain text.
- **Editing:** a B / I / link toolbar above Kuvaus (on phones it floats just above the keyboard), a **Kirjoita / Esikatsele** toggle, and Ctrl/Cmd+B, I, K in every formatted field.
- Titles, button labels and her free-text answers stay plain.

## Observability

- **Delivery per plan** (your plan view): "Lähetetty Telegramiin tänään klo 23.16", or "Ei mennyt perille…" / "Ei lähetetty Telegramiin…" next to the share-link button. If Telegram reports that she blocked the bot, her messages are turned off, Settings shows "Botti estetty: käytä verkkolinkkiä" and the send dialog offers the web link; her next `/start` clears it.
- **"Avattu"**: the first and last time each member opened each plan (Mini App or web link), written at most every 5 minutes. You see "Sam avasi suunnitelman …" and "Avattu … / Ei vielä avattu"; she sees "Eppu näki vastauksesi …" once you've opened the plan after her answer.
- **Workers Logs** (production and staging, kept 3 days): only our own JSON lines from `src/log.js`, with event types, plan/member ids and outcomes (`publish`, `dm`, `notify`, `send`, `save`, `confirm`, `open`, `tg_*`, `healthcheck`, `error`). Never URLs, tokens, plan text, answers or names; request logs are off because request paths can carry tokens. Read them in the dashboard (Workers → dates → Logs) or live with `npx wrangler tail`.
- **Healthchecks.io:** the 2-minute cron pings `HC_PING_URL` after delivering due notices (or `…/fail` if that failed), with a 5 s timeout; a failed ping never fails the cron, and without the secret nothing is sent. Suggested check: **period 2 minutes, grace 10 minutes** (Cloudflare can delay or skip a cron run now and then, and a deploy can briefly skip one).

## Notifications

- **Send:** you're notified immediately. A second Send within a minute is merged into one "päivitti vastauksensa" notice.
- **Edits after Send:** one "muutti vastauksiaan" notice after about 2 minutes without further edits (the 2-minute cron delivers it, so 2–4 minutes).
- **Invites:** a yes with auto-confirm sends one combined "🍻 Sovittu" notice instead.
- **"Answer by" passed with no answer:** a reminder from the daily cron at **05:00 UTC** (07:00 Helsinki in winter, 08:00 in summer).
- **ntfy.sh instead of Telegram:** set `vars.NOTIFIER` to `"ntfy"`, store a long random topic with `npx wrangler secret put NTFY_TOPIC` and subscribe to it. Everything goes through `src/notify/index.js`.

## Staging

A full copy for end-to-end testing: the `dates-staging` Worker and D1 database, its own secrets and a Telegram test bot; same code, deployed with `--env staging`. The flow for every change is **local tests → staging (phone test) → production**. Work happens on the `staging` branch; `master` is what's in production and catches up with a fast-forward merge after the phone test (see [docs/STAGING.md → Branches](docs/STAGING.md#branches)).

```bash
npm run staging:migrate      # D1 migrations on staging
npm run staging:deploy       # wrangler deploy --env staging
npm run staging:setup        # pair + links on staging
npm run staging:telegram     # test bot token (hidden prompt), webhook, commands
npm run staging:wipe         # delete all staging data (type "wipe"; refuses anything not named staging)
```

Staging shares the account's daily limits and uses 2 cron triggers (4 of the account's 5 in total). You play both roles: your Telegram is **Sam** on staging and you use Eppu's web link. The step-by-step test script is [docs/STAGING.md](docs/STAGING.md).

## Local development and tests

```bash
cp .dev.vars.example .dev.vars    # local-only values; setup.mjs adds TOKEN_SECRET
npm run db:migrate:local
node scripts/setup.mjs init --local
node test/mock-telegram.mjs &     # stand-in for the Telegram Bot API on :8789
npx wrangler dev --test-scheduled --var TG_BOT_TOKEN:123456:fake-test-token --var BOT_USERNAME:dates_test_bot
npm test                          # all suites, against http://localhost:8787
```

- **Browser test:** `test/paste.test.mjs` pastes into the Kuvaus field in headless Chromium at phone size (caret position, wrapping, the link button). Install the browser once with `npx playwright install --only-shell chromium`; without it, that file is skipped locally.
- **CI:** GitHub Actions runs the same steps on every push and pull request (`.github/workflows/test.yml`, Node LTS, throwaway secrets). There is no deploy step.
- **Cron locally:** `curl "http://localhost:8787/__scheduled?cron=*/2+*+*+*+*"` or `…cron=0+5+*+*+*`.
- **Screenshots:** `npm run screenshots` seeds made-up sample data into its own database, starts a separate Worker on :8790, takes 390×844 screenshots of every main screen in light and dark, runs a WCAG AA contrast check (axe-core) and writes `screenshots/neipalle-screenshots.zip` (git-ignored). `npm run screenshots -- --lang en` does the same in English (sample data and UI) into `screenshots/en/`. The sample members are called Alex and Sam. Needs `npx playwright install chromium` once.

## Deploy

```bash
npm run deploy                      # production: only from a clean master = origin/master (run new migrations first)
npm run staging:deploy              # staging (warns off the staging branch)
```

**Custom domain later:** add it to the Worker in the dashboard, set `vars.APP_URL`, deploy, and re-run `scripts/telegram-setup.mjs` so the webhook and menu button use it. Old `workers.dev` links keep working while `workers_dev` is `true`.

## Rotating tokens

| What | How |
|---|---|
| One member's links (main, plan and calendar links) | **⚙ Asetukset → Uusi linkki**, or `node scripts/setup.mjs rotate --remote --member Sam` (bumps `members.token_ver`) |
| A plan's public card link | **⋯ → Uusi jakolinkki** (bumps the plan's `shareVer`) |
| Everything at once | `node scripts/setup.mjs rotate-secret --remote` (new `TOKEN_SECRET`, prints new links) |
| Webhook secret | re-run `node scripts/telegram-setup.mjs` |
| Bot token | @BotFather `/revoke`, then re-run `telegram-setup.mjs` |

Mini App sessions aren't tokens: they rely on the bot token and Telegram's signature. See [SECURITY.md](SECURITY.md).

## Platform limits

| Resource | Limit | What this app uses |
|---|---|---|
| Worker requests | 100,000 / day | API calls only. Pages, JS, CSS, i18n and `/cal` are static assets, served without the Worker. The creator view polls every 20 s only while visible; the 2-minute cron runs about 720 times a day per environment. |
| Worker CPU | 10 ms / request | HMAC checks and JSON take well under 1 ms. |
| D1 reads | 5 M rows / day | A few rows per request; the idle cron reads ~0 rows thanks to partial indexes. |
| D1 writes | 100 k rows / day | One row per autosave (debounced); "Avattu" at most one row per member and plan every 5 minutes. |
| D1 storage | 5 GB | Kilobytes. |
| Cron Triggers | 5 per account | 2 per environment, 4 in total. |
| Workers Logs | 200 k events / day | A few lines per action; over the limit, logs are dropped. |

**When a limit is hit**, Cloudflare stops serving the Worker or D1 until the daily reset at 00:00 UTC: API calls fail, the app shows "The app is taking a break", static pages still load.

**Abuse protection:** bodies capped at 16 KB (enforced while streaming); plans capped at 10 questions, 12 options and 14 times plus text limits (`public/js/shared/plan.js → LIMITS`); at most 300 plans per pair; Workers Rate Limiting at 120 requests a minute per member, 20 failed logins a minute per IP (invalid tokens never reach D1), per-IP limits on public card and calendar endpoints and 3 replies a minute to Telegram non-members. Enforcement is approximate (counters per Cloudflare location); the daily request cap is the hard backstop. Responses send `Referrer-Policy: no-referrer`, a strict CSP and `X-Robots-Tag: noindex`.

## Ready for v2

What's planned, in order: [ROADMAP.md](ROADMAP.md). Already prepared in the code:

- **Proposing back:** set `can_propose = 1` for her. Answers are stored per `(plan, member)`, and notices go to whoever created the plan.
- **Swipe game:** tables `decks`, `cards`, `swipe_sessions`, with swipes as one JSON row per member per session; the same auth works in the Mini App.
- **Favorites:** a `favorites` table the builder copies options from.
- **Weather:** the browser calls Open-Meteo directly (add it to `connect-src` in `_headers`).
- **History:** the `plans_history` partial index on `confirmed_start`.
- **PWA:** a service worker that caches the shell and never `/api`.

## License

[MIT](LICENSE) © 2026 Eppu Ruotsalainen. The Bricolage Grotesque font is under the [SIL Open Font License](public/fonts/OFL.txt). Changes are listed in [CHANGELOG.md](CHANGELOG.md).
