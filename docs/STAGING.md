# Staging: end-to-end test script

Staging is a full copy of the app with its **own Worker, D1 database, secrets and Telegram test bot**. It never touches production data.

| | Production | Staging |
|---|---|---|
| Worker | `dates` | `dates-staging` |
| URL | https://dates.eppuruotsalainen.workers.dev | https://dates-staging.eppuruotsalainen.workers.dev |
| D1 database | `dates` | `dates-staging` |
| Bot | @NEIPAlle_bot | your test bot |
| Secrets | `wrangler secret put X` | `wrangler secret put X --env staging` |
| Deploy | `npx wrangler deploy` | `npx wrangler deploy --env staging` |

Both run on the same Cloudflare account, so they share the Free plan's daily limits. Staging uses 2 cron triggers, so the account uses 4 of its 5 in total.

## How you play both roles

- **You as Eppu:** use the **Eppu staging link** in a browser. Don't connect Eppu's Telegram in staging.
- **You as Sam:** connect **your own Telegram** to the **Sam** member with an invite. In Telegram you're then Sam: the bot DMs and the Mini App identify you as her.
- **Eppu's notifications** go to `TG_CHAT_ID`, which `telegram-setup` sets to your chat with the test bot. Both roles' bot messages therefore land **in the same chat**:
  - **Sam's side:** messages starting with "🍺 Eppu ehdottaa…" or "🍻 Treffit sovittu!", the ✅ ❔ ❌ buttons, and **Avaa** buttons that open the Mini App.
  - **Eppu's side:** "Sam vastasi…", "Sam muutti vastauksiaan…" and "Sam yhdisti Telegramin". Their **Avaa suunnitelma** buttons open Eppu's web view in the browser.
- **One Telegram account can belong to only one member.** If you also connected yourself as Eppu, Sam would be disconnected.

## 0. One-time setup

Already done: the staging database and Worker were created, deployed and set up with `setup.mjs`, which printed the two staging links.

Your part:

```bash
cd ~/code/date-plan && source ~/.nvm/nvm.sh
npm run staging:telegram        # = node scripts/telegram-setup.mjs --env staging
```

1. When asked, paste the **test bot's** token. The input is hidden, and the token is stored only as a staging secret.
2. When asked, send any message to the test bot, then press Enter. That chat becomes `TG_CHAT_ID`, which receives Eppu's notifications.
3. The script sets up the webhook, the commands and the menu button for staging. No config edit is needed: the Worker looks up the bot's username itself.

If you've lost the links:

```bash
node scripts/setup.mjs links --remote --env staging
```

The script asks for the staging `TOKEN_SECRET`. If you don't have it, wipe staging and set it up again (see the end of this file).

## A. Draft several plans (as Eppu, browser)

1. **Uusi suunnitelma**, then fill in "Perjantai-ilta?":
   - 2–3 times (use the quick-add chips)
   - two activities from the ideas
   - one custom question from "Kysymysideoita"
   - **Tallenna**

   ✔ You land on the plan view with a **Luonnos** badge and the note "Sam ei näe tätä…". Nothing arrives in Telegram.
2. **Uusi suunnitelma**, "Vapaa pe 18.00?":
   - keep exactly **one** time
   - remove the "Tekeminen" question (trash icon)
   - **Tallenna**, then turn on **Merkitse valmiiksi**

   ✔ The badge changes to **Valmis**.
3. A third plan, "Vanha aika": one time with **yesterday's date**. **Tallenna**, then go back to the overview, open its **⋯** menu and choose **Merkitse valmiiksi**.
4. Mark "Perjantai-ilta?" ready too, from the ⋯ menu or the switch.

   ✔ The overview shows three **Valmis** drafts and a **Lähetä kaikki valmiit (3)** button.
5. Open any draft and tap **Lähetä**.

   ✔ A warning appears: "Sam ei ole vielä yhdistänyt Telegramia". Tap **Peruuta**; nothing is sent.

## B. Connect Telegram (as Sam)

1. Go to **⚙ Asetukset**, then **Telegram-kutsu** next to "Linkki: Sam". Copy the `t.me/…?start=…` link. It's valid for 7 days and works once.
2. Open the link on your phone and tap **Start**.

   ✔ The bot replies "Hei Sam! Yhdistetty…". The chat's menu button says **Avaa**.
3. In the same chat, Eppu's notice arrives.

   ✔ **"Sam yhdisti Telegramin"** — "Sinulla on 3 valmista suunnitelmaa lähetettävänä."
4. Reopen **⚙ Asetukset**.

   ✔ It shows "✓ Telegram yhdistetty" for Sam.

## C. Send (as Eppu)

1. In the overview, tap **Lähetä kaikki valmiit (3)**.

   ✔ A warning lists **Vanha aika** with its past time. Tap **Lähetä silti**.

   ✔ A toast says "3 suunnitelmaa lähetetty Telegramiin". No link dialog appears, because she's reachable.
2. Check Telegram.

   ✔ Three DMs start with "🍺 Eppu ehdottaa treffejä:".

   ✔ "Vapaa pe 18.00?" has ✅ Kyllä / ❔ Ehkä / ❌ Ei buttons plus **Avaa**. The others have only **Avaa**.
3. Check the overview.

   ✔ The three plans are under "Odottaa vastausta".

## D. Answer as Sam

1. **Chat buttons:** on "Vapaa pe 18.00?", tap **✅ Kyllä**.

   ✔ A small popup says "Tallennettu ✓". The message gains "Vastauksesi: ✅ Kyllä", and the chosen button is marked ●.

   ✔ Within seconds Eppu's notice arrives: **"Sam vastasi: ”Vapaa pe 18.00?”"** with the summary.
2. Tap **❔ Ehkä**.

   ✔ The message updates. No notice comes immediately; **after 2–4 minutes** "Sam muutti vastauksiaan…" arrives.
3. **Mini App:** on "Perjantai-ilta?", tap **Avaa**.

   ✔ It opens inside Telegram, with no browser.

   ✔ It shows "Lähettäjä: Eppu" and follows Telegram's light or dark mode.
4. Answer **some** questions.

   ✔ The status shows "Tallennetaan… → Tallennettu", and the Send button says "Lähetä · N vastaamatta".
5. In the browser, as Eppu, open "Perjantai-ilta?".

   ✔ It shows the **Kesken** badge. Her answers appear within about 20 s, or immediately when the tab regains focus.
6. In the Mini App, answer everything and tap **Lähetä**.

   ✔ The "Lähetetty!" screen shows the clinking glasses.

   ✔ Eppu's notice "Sam vastasi…" arrives with ✅ ❔ ❌ ▫️ per time slot.

## E. Edit after Send

1. In the Mini App, tap **Muuta vastauksia** and change one answer.

   ✔ The status line says "Muutokset tallennettu – Eppu saa tiedon pian".
2. Make a second change within a minute.

   ✔ Eppu's view shows **Päivitetty**. After 2–4 minutes **one** "Sam muutti vastauksiaan…" notice arrives, not two.

## F. Lock in and .ics (as Eppu)

1. Open "Perjantai-ilta?" in the browser and go to **Lukitse treffit**. Pick a time, an activity and a note, then tap **Lukitse treffit**.

   ✔ The gold "Treffit sovittu!" card appears.
2. Check Telegram (Sam).

   ✔ "🍻 Treffit sovittu!" arrives with 🗓 time, 📍 place, 🔗 link and 📝 note, plus **Lisää kalenteriin** and **Avaa** buttons.
3. Tap **Lisää kalenteriin**.

   ✔ The bot sends `treffit.ics`. Open it: the time is correct (Helsinki), the title is "Treffit: …", and there are reminders 1 day and 2 h before.
4. In the Mini App, open the plan and tap **Lisää kalenteriin** on the card.

   ✔ It says "Lähetetty Telegram-keskusteluusi", and the file appears in the chat.
5. In Eppu's browser, tap **Lisää kalenteriin**.

   ✔ It downloads `treffit.ics`.
6. Lock in "Vapaa pe 18.00?" too.

   ✔ Its original DM loses the ✅ ❔ ❌ buttons; only **Avaa** remains.

## G. Reschedule and cancel (as Eppu)

1. On the date card, tap **Vaihda aikaa**, pick another time, then **Tallenna uusi aika**.

   ✔ Sam gets "Treffeille uusi aika".

   ✔ Opening the new `.ics` updates the same calendar event, because it has the same UID and a higher SEQUENCE. Behaviour varies by calendar app.
2. Tap **Peru treffit** and confirm.

   ✔ The card turns grey with strikethrough ("Treffit peruttiin").

   ✔ Sam gets "Treffit peruttiin: …".

## H. Optional: /stop and the web link fallback

1. As Sam, send `/stop` to the bot.

   ✔ It replies "Selvä, ei enempää viestejä…".
2. As Eppu, create, save and **Lähetä** a new plan.

   ✔ A warning says "Sam on keskeyttänyt Telegram-viestit". Tap **Lähetä ja jaa linkki**; the result dialog offers **Jaa linkki**.
3. Open that link in another browser or a private window.

   ✔ It works as Sam.
4. Send `/start`.

   ✔ It replies "Viestit ovat taas päällä." and the menu button stays **Avaa**.

## Wipe staging and start over

```bash
npm run staging:wipe            # asks you to type "wipe"; staging only, the schema stays
npm run staging:setup           # new pair, a new staging TOKEN_SECRET, and new links
```

Your chat with the test bot stays. Create a new invite from ⚙ Asetukset to connect again.

The wipe script only runs against an environment and database whose names contain "staging". It can't touch production.

## Deploying changes to staging

```bash
npm run staging:migrate         # if there are new migrations
npm run staging:deploy
```
