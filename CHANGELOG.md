# Changelog

All notable changes. Dates are when the change reached production.

## Unreleased

### Telegram chats follow the plan
- Every bot message is recorded per plan and member (`tg_messages`, migration `0006_tg_messages.sql`).
- Lock-in removes the original plan message; a reschedule leaves only the newest time (and removes reminders for the old one); a cancel leaves only "Peruttu" (now with **Poista kalenterista**); closed / expired plans lose their answer buttons; reminders go once the plan has ended; a newer notice about the same plan replaces the older.
- Deleting a plan cleans its messages in both chats; a locked-in plan still ahead is cancelled first and kept hidden until its time has passed, so its calendar link can still remove the event.
- Telegram's limits: messages under 48 h are deleted, older ones edited to a short neutral line without buttons. A blocked bot or a gone chat is skipped, never retried. A tap on an old message of a deleted or finished plan removes its buttons.


### Reminders in Telegram
- "⏰ Huomenna: …" / "⏰ Tänään: …" / "⏰ 2 tunnin päästä: …", the time on a 🗓 line, with activity, place, link and **Avaa suunnitelma**, in each member's language, from the 2-minute cron. Up to two per plan: the evening before at 18, the same morning at 9 (the default, also for plans locked in before reminders), 2 h or 1 h before.
- Per plan (builder → Lisäasetukset, and **Muuta** on a locked-in plan): timing and who (both / only me / only her). Per member (⚙ Asetukset): on/off and the default timing for new plans; a member's own "off" or /stop always wins.
- The answering member's **Muistutukset** card under their "Sovittu!" card: their upcoming reminders (or why none), **Muistuta minua** for that plan while reminders are ahead (opt-out stored per response, migration `0005_remind_optout.sql`), and a link to Asetukset.
- Places, addresses and links never hyphenate; the Mini App relies on Telegram's back button (no in-page arrow).
- Sent once (`reminder_log`), never late (a moment that passed before the lock-in or change is skipped; up to 20 min late if the cron was), reschedule gets a fresh set, cancel stops them. The plan view lists what's scheduled and sent. Migration `0004_reminders.sql`.


## 2026-11-23 (later the same day)

### Answering
- **Her own suggestions:** up to 3 times on the time question (the builder's date / start / end picker, plus an optional note) and up to 3 own options per choice question (label, place, link, note), where the plan allows another answer. Stored in her answers; older free-text answers still show.
- Telegram: invites that allow another time get an **Ehdota muuta aikaa** button that opens the Mini App at that section.

### Lock-in
- Her suggested times and options are normal lock-in choices, marked "{name} ehdotti"; locking one in works like the proposer's own (DM, `.ics`, calendar, reschedule). Notices list them ("💡 Sam ehdotti: …").
- Locking in a time she answered Maybe or No asks first; "no" times are marked and never preselected.
- Nothing to lock in (no to every time, nothing suggested): **Ehdota toista aikaa** (new draft, time cleared) or **Sulje suunnitelma** ("Ei käynyt", nothing sent). Her changed answer brings the lock-in back.
- Open plans whose times have all passed become "Vanhentunut" with the daily cron, without messages.

### Internals
- Shared time and option editors (`public/js/editors.js`) for the builder and her suggestions.
- Deploy guards: `npm run deploy` and `npm run db:migrate:remote` only from a clean `master` equal to `origin/master`; `npm run release`; `CLAUDE.md` workflow.

## [1.0.0] – 2026-11-23

First tagged release: everything built so far.

### Planning
- Plans for two: the proposer creates, the other answers; roles are per plan.
- **Invites** as the default plan type: one time, place and link, and the proposer's own answer buttons tagged yes / maybe / no, with presets; optional auto-confirm on a yes.
- **Polls** with several times, activities and custom questions ("+ Lisää kysymys"); place and link once for all times, with per-time exceptions.
- **Drafts:** saving and sending are separate; drafts can be marked ready and sent together; warnings for past dates and unreachable Telegram.
- **Formatting** (Markdown subset) in descriptions, option notes and lock-in notes, with a toolbar, preview and keyboard shortcuts; safe rendering for the web, Telegram and calendar files.

### Answering
- Answer in the browser, in the Telegram Mini App, or with invite buttons in the chat; autosave on every tap.
- Progress line ("Vastaamatta: 2 aikaa ja 1 kysymys"), highlight of open items, and a check before sending with gaps.
- Repeat sends and later edits notify the proposer once ("päivitti vastauksensa", delayed "muutti vastauksiaan").

### Lock-in and calendar
- "Sovittu!" card; reschedule and cancel keep one calendar event (same UID, higher SEQUENCE).
- Calendar files served by the Worker (`/ics/<token>.ics`) with per-device "Lisää kalenteriin" (iOS add-event view, Google Calendar on Android, a menu elsewhere) and the static `/cal` landing page for links opened from Telegram.
- **Public card links**: read-only "Sovittu!" card for anyone, revocable, without names, notes or answers.

### Telegram
- Bot with one-time invites (latest one only, expiry shown, confirmation before moving a connection), plan / lock-in / reschedule / cancel DMs, Mini App, `/start` `/stop` `/help`.
- Warm welcome; one neutral, rate-limited reply for non-members.
- Notices to the proposer open the Mini App when connected (else a full-access link); every plan view has a way back.

### Observability and operations
- Delivery status per plan, blocked-bot detection (messages off, web link offered), and "Avattu" (first/last open, mutual "näki vastauksesi").
- Privacy-safe structured Workers Logs; Healthchecks.io ping from the 2-minute cron.
- Staging environment with its own Worker, database and test bot, plus a step-by-step test script.
- Test suite (node:test) with a mock Telegram API, run by GitHub Actions; screenshot and contrast-check script.

### Design
- NEIPAlle? look: magenta and gold, beer-foam card, Bricolage Grotesque headings, light and dark (also following Telegram's theme), WCAG AA contrast.
- Finnish and English throughout, neutral wording (not only dates), no spaced dashes in copy, hyphenation for long words.
- Phone details: keyboard-safe bottom bars, compact send bar, toolbar above the keyboard.

[1.0.0]: https://github.com/EppuRuotsalainen/date-plan/releases/tag/v1.0.0
