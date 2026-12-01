# NEIPAlle?: notes for Claude

A planner for two (Eppu proposes, Sam answers). Cloudflare Worker + D1, vanilla JS, Telegram bot and Mini App. See README.md for how it works and docs/STAGING.md for staging, branches and the phone test sections.

## Workflow

**Small changes** (copy, styling, small fixes, minor tweaks):
- Commit on `staging`, `npm run staging:deploy`, run the tests, `git push`.
- No proposal, no PR, no full screenshot set, no new docs/STAGING.md section.
- Screenshots only of the affected screens, and only if the change is visual.
- Summary: what changed, tests passed, what to glance at on staging. Short.

**Bigger features** (data model, lock-in, Telegram flows, anything new for Sam):
- Proposal first (screens, data, how it interacts), wait for the OK.
- Build on `staging`, tests, phone test steps (a docs/STAGING.md section). PR optional.

**When unsure** which one it is: ask in one line.

**Production** has live users (Eppu and Sam on the real bot):
- Never message, invite or rotate links on production; never run scripts/telegram-setup.mjs against it.
- Release only with `npm run release`, and only after Eppu says so. It fast-forwards master, pushes, runs the guarded migration (if any) and the guarded deploy. A pending migration needs Eppu at a terminal (`! npm run release`).
- Never deploy with plain `npx wrangler deploy` (it skips the guards).

## Basics

- Node via nvm: `source ~/.nvm/nvm.sh` before node / npm / npx.
- Branches: work on `staging`; `master` = production.
- Tests: `npm test` against `wrangler dev` on :8787 plus the mock Telegram API on :8789 (README → Local development and tests). Test files that create plans use their own test pair, so the real pair's per-member rate limit and plan cap stay free.
- Screenshots: `npm run screenshots` (own Worker on :8790, sample data, contrast check).
- Copy: Finnish and English in `public/i18n/{fi,en}.json` (same keys; no spaced dashes; names never inflected: "{name} ehdotti", not "Samin").
- Commits and pushes to `staging` are part of the workflow above; `master` and production only through `npm run release`, when Eppu says so. End commit messages with the Co-Authored-By line.
- Never write the Telegram bot token to a file. The app must never cost money (Workers Free plan).

## Privacy: never commit

- Never commit personal data: real names of anyone but Eppu (sample data uses Alex and Sam), real Telegram user or chat IDs, email addresses other than noreply ones, phone numbers, tokens or other secrets, production data (D1 rows, exports, screenshots of the real pair). This covers files, file names and commit messages. Tests and screenshots use synthetic IDs and sample data only.
- `scripts/privacy-check.mjs` enforces it: generic patterns in the script, the real terms in a denylist that never enters the repo (`~/.config/privacy-denylist/date-plan.txt` locally, the `PRIVACY_DENYLIST` Actions secret in CI). Never copy the denylist or any of its terms into the repo, an issue, a PR, a commit message or a reply; its output shows only file:line and the rule number, and must stay that way.
- Once per clone (worktrees and agents too): `git config core.hooksPath .githooks`, so `.githooks/pre-commit` (staged changes) and `.githooks/commit-msg` (the message) run the check. Don't bypass it with `--no-verify`; if it flags something, fix the change.
- CI: `.github/workflows/privacy.yml` runs gitleaks (`.gitleaks.toml`) and the check on every push and pull request.
