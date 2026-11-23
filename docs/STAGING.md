# Staging: end-to-end test script

Staging is a full copy of the app with its **own Worker, D1 database, secrets and Telegram test bot**. It never touches production data.

| | Production | Staging |
|---|---|---|
| Worker | `dates` | `dates-staging` |
| URL | https://dates.eppuruotsalainen.workers.dev | https://dates-staging.eppuruotsalainen.workers.dev |
| D1 database | `dates` | `dates-staging` |
| Bot | @NEIPAlle_bot | your test bot |
| Secrets | `wrangler secret put X` | `wrangler secret put X --env staging` |
| Deploy | `npm run deploy` (guarded, see [Branches](#branches)) | `npm run staging:deploy` |

Both run on the same Cloudflare account, so they share the account's daily limits. Staging uses 2 cron triggers, so the account uses 4 of its 5 in total.

## How you play both roles

- **You as Eppu:** use the **Eppu staging link** in a browser. Don't connect Eppu's Telegram in staging.
- **You as Sam:** connect **your own Telegram** to the **Sam** member with an invite. In Telegram you're then Sam: the bot DMs and the Mini App identify you as her.
- **Eppu's notifications** go to `TG_CHAT_ID`, which `telegram-setup` sets to your chat with the test bot. Both roles' bot messages therefore land **in the same chat**:
  - **Sam's side:** messages starting with "🍺 Eppu ehdottaa:", "🍻 Sovittu!", "Uusi aika:" or "Peruttu:", the answer buttons, and **Avaa** buttons that open the Mini App.
  - **Eppu's side:** "Sam vastasi…", "Sam muutti vastauksiaan…", "🍻 Sovittu: …" and "Sam yhdisti Telegramin". Their **Avaa suunnitelma** buttons open Eppu's web view in the browser.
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

1. **Uusi suunnitelma**. It opens as an **invite**: Aika, Vastausnapit and "Sovi automaattisesti Kyllä-vastauksesta". Fill in "Perjantai-ilta?", then turn it into a poll:
   - tap **+ Lisää kysymys** and confirm ("Suunnitelmasta tulee kysely…")

     ✔ The answer buttons disappear; you now have the time card and an empty question.
   - add 1–2 more times (use the quick-add chips)
   - tap **+ Tekeminen** and add two activities from the ideas
   - fill the empty question from "Kysymysideoita" (or delete it)
   - **Tallenna**

   ✔ You land on the plan view with a **Luonnos** badge and the note "Sam ei näe tätä…". Nothing arrives in Telegram.
2. **Uusi suunnitelma**, "Vapaa pe 18.00?", kept as an invite:
   - keep the default buttons
   - turn **off** "Sovi automaattisesti Kyllä-vastauksesta" (you'll lock this one in yourself in F)
   - **Tallenna**, then turn on **Merkitse valmiiksi**

   ✔ The badge changes to **Valmis**.
3. A third plan (an invite is fine), "Vanha aika": a time with **yesterday's date**. **Tallenna**, then go back to the overview, open its **⋯** menu and choose **Merkitse valmiiksi**.
4. Mark "Perjantai-ilta?" ready too, from the ⋯ menu or the switch.

   ✔ The overview shows three **Valmis** drafts and a **Lähetä kaikki valmiit (3)** button.
5. Open any draft and tap **Lähetä**.

   ✔ A warning appears: "Sam ei ole vielä yhdistänyt Telegramia". Tap **Peruuta**; nothing is sent.

## B. Connect Telegram (as Sam)

1. Go to **⚙ Asetukset**, then **Telegram-kutsu** next to "Linkki: Sam". Copy the `t.me/…?start=…` link. It's valid for 7 days and works once; making a new one cancels the earlier unused one. Settings then shows "Kutsu voimassa … asti".
2. Open the link on your phone and tap **Start**.

   ✔ The bot replies "Hei Sam! 🍺 Eppu lähettää ehdotuksensa tänne. Vastaat niihin suoraan napeilla." The chat's menu button says **Avaa**. `/help` explains /stop, /start and that the web link keeps working.
3. In the same chat, Eppu's notice arrives.

   ✔ **"Sam yhdisti Telegramin"**, then "Sinulla on 3 valmista suunnitelmaa lähetettävänä."
4. Reopen **⚙ Asetukset**.

   ✔ It shows "✓ Telegram yhdistetty" for Sam.

## C. Send (as Eppu)

1. In the overview, tap **Lähetä kaikki valmiit (3)**.

   ✔ A warning lists **Vanha aika** with its past time. Tap **Lähetä silti**.

   ✔ A toast says "3 suunnitelmaa lähetetty Telegramiin". No link dialog appears, because she's reachable.
2. Check Telegram.

   ✔ Three DMs start with "🍺 Eppu ehdottaa:" and the plan title in bold on the next line.

   ✔ "Vapaa pe 18.00?" shows 🗓 the time, then three buttons, one per row and without emoji: "Kyllä, tulen mukaan!", "Ehkä, kerron myöhemmin", "En pääse, mulla on muuta", and **Avaa suunnitelma**. "Perjantai-ilta?" has only **Avaa**.
3. Check the overview.

   ✔ The three plans are under "Odottaa vastausta".

## D. Answer as Sam

1. **Chat buttons:** on "Vapaa pe 18.00?", tap **Kyllä, tulen mukaan!**.

   ✔ A small popup says "Tallennettu ✓". The message gains "Vastauksesi: Kyllä, tulen mukaan!", and the chosen button is marked ●.

   ✔ Within seconds Eppu's notice arrives: **"Sam vastasi: ”Vapaa pe 18.00?”"** with "✅ Kyllä, tulen mukaan!". The plan is **not** locked (auto-confirm is off for this one).
2. Tap **Ehkä, kerron myöhemmin**.

   ✔ The message updates. No notice comes immediately; **after 2–4 minutes** "Sam muutti vastauksiaan…" arrives.
3. **Mini App:** on "Perjantai-ilta?", tap **Avaa**.

   ✔ It opens inside Telegram, with no browser.

   ✔ It shows "Lähettäjä: Eppu" and follows Telegram's light or dark mode.
4. Answer **some** questions.

   ✔ The status shows "Tallennetaan… → Tallennettu", and above the button "Vastaamatta: N aikaa ja N kysymys(tä)", and the button says "Lähetä vastaukset".
5. In the browser, as Eppu, open "Perjantai-ilta?".

   ✔ It shows the **Kesken** badge. Her answers appear within about 20 s, or immediately when the tab regains focus.
6. In the Mini App, answer everything and tap **Lähetä**.

   ✔ The "Lähetetty!" screen shows the clinking glasses.

   ✔ Eppu's notice "Sam vastasi…" arrives with ✅ ❔ ❌ ▫️ per time slot.

## E. Edit after Send

1. In the Mini App, tap **Muuta vastauksia** and change one answer.

   ✔ The status line says "Muutokset tallennettu. Eppu saa tiedon pian.".
2. Make a second change within a minute.

   ✔ Eppu's view shows **Päivitetty**. After 2–4 minutes **one** "Sam muutti vastauksiaan…" notice arrives, not two.

## F. Lock in and .ics (as Eppu)

1. Open "Perjantai-ilta?" in the browser and go to **Lukitse**. Pick a time, an activity and a note, then tap **Lukitse**.

   ✔ The gold "Sovittu!" card appears.
2. Check Telegram (Sam).

   ✔ "🍻 Sovittu!" arrives, then **Perjantai-ilta?** in bold, "Tekeminen: …", 🗓 time, 📍 place, 🔗 link and 📝 note, plus **Lisää kalenteriin** and **Avaa** buttons.
3. Tap **Lisää kalenteriin** in the bot message (a link button now, not a file).

   ✔ iPhone: the calendar's add-event view opens: time correct (Helsinki), title "Perjantai-ilta?", activity and note in the notes, "Seurana Eppu", reminders 1 day and 2 h before. Android: the browser downloads or opens the `.ics`.
4. In the Mini App, open the plan and tap **Lisää kalenteriin** on the card.

   ✔ iPhone: Safari opens with the add-event view (not inside Telegram). Android: Google Calendar's "new event" opens with the details filled in.
5. In Eppu's browser, tap **Lisää kalenteriin** (see section L for each device).

   ✔ Computer: a small menu offers "Apple / Outlook (.ics)" and "Google-kalenteri".
6. Lock in "Vapaa pe 18.00?" too. The lock-in has no time picker (an invite has one time): add a note and tap **Lukitse**.

   ✔ Its original DM loses the answer buttons; only **Avaa suunnitelma** remains. Sam gets "🍻 Sovittu!".

## G. Reschedule and cancel (as Eppu)

1. On "Perjantai-ilta?"'s card, tap **Vaihda aikaa**, pick another time, then **Tallenna uusi aika**. (Invites are rescheduled by editing their one time: see I.9.)

   ✔ Sam gets "Uusi aika:", then **Perjantai-ilta?** in bold, with the new time, the same activity and the note.

   ✔ Opening the new `.ics` updates the same calendar event, because it has the same UID and a higher SEQUENCE. Behaviour varies by calendar app.
2. Tap **Peru suunnitelma** and confirm ("Perutaanko ”Perjantai-ilta?”?").

   ✔ The card turns grey with strikethrough ("Peruttu").

   ✔ Sam gets "Peruttu:", then **Perjantai-ilta?** in bold.

## H. Optional: /stop and the web link fallback

1. As Sam, send `/stop` to the bot.

   ✔ It replies "Selvä, ei enempää viestejä…".
2. As Eppu, create, save and **Lähetä** a new plan.

   ✔ A warning says "Sam on keskeyttänyt Telegram-viestit". Tap **Lähetä ja jaa linkki**; the result dialog offers **Jaa linkki**.
3. Open that link in another browser or a private window.

   ✔ It works as Sam.
4. Send `/start`.

   ✔ It replies "Viestit ovat taas päällä." and the menu button stays **Avaa**.

## I. Invites (one time, your own answer buttons)

1. As Eppu: **Uusi suunnitelma**, "Leffaan perjantaina?", description "Dune 3 Tennarissa".
   - Aika: tap a quick chip, then set an end time.
   - Paikka "Tennispalatsi", Linkki `finnkino.fi` (it becomes `https://finnkino.fi/` when you leave the field).
   - Vastausnapit: tap each preset under **Pohjat** and see the buttons change. Finish with **Perus**.
   - Change a button's type (Kyllä / Ehkä / Ei): its color follows.
   - Set every button to Ehkä or Ei.

     ✔ "Ainakin yhden napin pitää olla Kyllä-tyyppiä." appears. Set one back to Kyllä.
   - Type a label over 30 characters.

     ✔ "Voi lyhentyä Telegramissa (31/40)" appears; you can't type past 40.
   - Switch the plan language to EN and back.

     ✔ Preset buttons follow the language; buttons you've edited stay as typed.
   - **+ Lisää nappi** (max 4); trash is disabled at 2 buttons.
   - Keep **Sovi automaattisesti Kyllä-vastauksesta** on.
   - **Esikatsele**: the time card and the buttons, tapping says it's only a preview.
   - **Tallenna**, then **Lähetä**.
2. Check Telegram (Sam).

   ✔ One message: "🍺 Eppu ehdottaa:", **Leffaan perjantaina?**, the description, 📍 Tennispalatsi, 🔗 link, 🗓 time, then one button per row with no emoji, then **Avaa suunnitelma**. A long label is cut with "…" but shows in full after you pick it.
3. Tap **Ehkä, kerron myöhemmin**.

   ✔ "Vastauksesi: Ehkä, kerron myöhemmin", ● on that button. Eppu gets "Sam vastasi…" with "❔ Ehkä, kerron myöhemmin".

   ✔ Eppu's overview shows the row under "Sinun vuorosi" with her answer as the subtitle (yellow dot).
4. Tap **En pääse, mulla on muuta** within 2 minutes.

   ✔ Nothing immediately; Eppu's view shows **Päivitetty**.
5. Before the 2 minutes are up, tap **Kyllä, tulen mukaan!**.

   ✔ The message's buttons disappear except **Avaa suunnitelma**, and it shows "Vastauksesi: Kyllä, tulen mukaan!".

   ✔ Sam gets "🍻 Sovittu!", **Leffaan perjantaina?**, 🗓 📍 🔗, plus **Lisää kalenteriin**. The .ics is `leffaan-perjantaina.ics` with the title "Leffaan perjantaina?".

   ✔ Eppu gets exactly **one** notice: "🍻 Sovittu: ”Leffaan perjantaina?”", "Sam vastasi: ✅ Kyllä, tulen mukaan!" and the time. No "muutti" notice arrives later.
6. Tap any old button again.

   ✔ The popup says it can't be changed anymore.
7. **Mini App path:** send another invite (auto-confirm on), open it with **Avaa** in Telegram.

   ✔ Time card, the buttons in a column, "Vastauksesi lähtee heti, kun valitset." and "Jos valitset ”…”, aika sovitaan saman tien."

   ✔ Tap Ehkä: "Lähetetty · voit vaihtaa vastausta…". Tap Kyllä: the view switches to the gold "Sovittu!" card.
8. As Eppu, open a locked invite.

   ✔ The answers card shows the time and her button label in the tag color. The date card has **Lisää kalenteriin**, **Jaa**, **Vaihda aikaa** and **Peru suunnitelma**.
9. **Reschedule the invite** ("Leffaan perjantaina?"): tap **Vaihda aikaa**.

   ✔ The form shows the current date, start, end, place and link, plus the note. There's no time picker list.
   - Change the date and start, change the place, and enter a link without `https://` (it's completed when you leave the field).

     ✔ The summary line above the button follows your edits.
   - **Tallenna uusi aika**.

   ✔ The card shows the new time, place and link; the plan's own time changed too (Muokkaa is not needed).

   ✔ Sam gets "Uusi aika:", **Leffaan perjantaina?** in bold, 🗓 the new time, 📍 📝, and **Lisää kalenteriin**.

   ✔ Opening the new `leffaan-perjantaina.ics` moves the existing calendar event instead of adding a second one (same UID, higher SEQUENCE; behaviour varies by calendar app).
   - Tap **Vaihda aikaa** again, then **Peruuta**: nothing changes and no message is sent.

## J. Shared place and link (plans with several times)

1. As Eppu: **Uusi suunnitelma** → **+ Lisää kysymys** → confirm. Delete the empty question.
   - At the top of **Ajat**: Paikka "Kahvila Regatta", Linkki `example.com`.

     ✔ The hint says they apply to all times.
   - Add two more times. On the second, open **Vain tälle ajalle**: its fields show the shared values as greyed placeholders. Enter Paikka "Meillä" and a note.
   - **Tallenna**, **Lähetä**.
2. Telegram (Sam): the DM shows 📍 Kahvila Regatta and 🔗 the link once, after the description.
3. Her view: the shared place and link show once at the top of the times card; only the second time shows "Meillä" and its note.
4. Answer and send; as Eppu lock in the **first** time.

   ✔ The card and her "🍻 Sovittu!" DM show 📍 Kahvila Regatta and 🔗 the link.
5. **Vaihda aikaa** → the second time → **Tallenna**.

   ✔ "Uusi aika:" shows 📍 Meillä, the shared 🔗 link and 📝 the note.
6. An invite: its Paikka / Linkki work as before (they're the plan's shared place and link).

## K. Public card link (locked plans)

1. As Eppu, open a locked plan and tap **Jaa** on the gold card.

   ✔ The share text is "NEIPAlle? · {title}" with the time on the next line. The link ends in `#c=c1.…` (no `k=`).
2. Open the link in a private window (or send it to yourself and open it on another device).

   ✔ Only the "Sovittu!" card: title, time, place, link, the activity on its own line (if it was locked with one) and **Lisää kalenteriin**. No names ("Seurana …"), no description, notes or answers, no other plans, no buttons to change anything.

   ✔ **Lisää kalenteriin** works as in section L; the event has no names or notes, and it updates the same calendar event as Sam's.
3. Open the link in the browser where your own link is saved, then go back to your app.

   ✔ The card shows; your own app still opens normally afterwards.
4. **⋯ → Jaa linkki**: this is still Sam's personal plan link (`#k=…&p=…`).
5. **⋯ → Uusi jakolinkki**, confirm.

   ✔ "Uusi jakolinkki luotu" and the share sheet opens with a new link. The old link now shows "Linkki ei ole voimassa".
6. **Peru suunnitelma**, then open the current card link.

   ✔ A grey "Peruttu" card with the title and time only: no place, no link, no calendar button.

## L. "Lisää kalenteriin" on each device

The button opens the calendar file served by the app (`/ics/…`), so phones show their own "add event" view instead of downloading a file.

1. **iPhone, Safari** (your or Sam's staging link), a locked plan: tap **Lisää kalenteriin**.

   ✔ The iOS "Add to Calendar" view opens with the event; tapping **Add** saves it. The app page stays where it was.
2. **iPhone, Mini App** (Sam in the test bot): open the locked plan with **Avaa**, tap **Lisää kalenteriin**.

   ✔ Your browser opens a short NEIPAlle? page (`/cal`), which immediately shows the single-event "Add to Calendar" preview (not "Add Subscription Calendar"). If it doesn't, the page's **Lisää kalenteriin** button opens it.
3. **iPhone, bot button**: in a new "🍻 Sovittu!" message, tap **Lisää kalenteriin**.

   ✔ Same as above: the `/cal` page, then the event preview. Tapping an old message's button from before the calendar update still sends the file into the chat.
4. **Android** (if available), browser and Mini App: tap **Lisää kalenteriin**.

   ✔ Google Calendar's "new event" opens with title, time, place and the plan link in the description. **Lataa .ics-tiedosto** under it downloads the file.
5. **Computer**: tap **Lisää kalenteriin**.

   ✔ A menu: **Apple / Outlook (.ics)** downloads or opens the file, **Google-kalenteri** opens Google Calendar in a new tab.
6. **Reschedule** (Vaihda aikaa), then tap the same **Lisää kalenteriin** in the old bot message again.

   ✔ It shows the new time (the link always gives the current version), and adding it updates the existing event.
7. **⋯ → Uusi jakolinkki**, then tap the bot button again.

   ✔ It still works: "Uusi jakolinkki" revokes only the public card link and the public card's calendar file.
8. ⚙ Asetukset → **Uusi linkki** next to Sam (this also changes her web link), then tap the old bot button.

   ✔ "not found": her calendar links follow her link version. Yours keep working. Her app (new link or Mini App) gets a fresh calendar link.

## M. Telegram invites

1. ⚙ Asetukset → **Telegram-kutsu** next to Sam (she's connected).

   ✔ "Sam on jo yhdistänyt Telegramin" asks for confirmation first. **Luo kutsu** creates the link.
2. Create a second invite right after.

   ✔ The row shows "Kutsu voimassa {date, time} asti" for the latest one. The first link now replies "ei kelpaa" in Telegram; only the latest works.
3. Use the latest invite from the same Telegram account.

   ✔ "Hei Sam! 🍺 Eppu lähettää ehdotuksensa tänne…"; reopening Settings no longer shows an invite expiry.

## N. Strangers (someone who isn't a member)

Use a second Telegram account (or ask someone) and open the test bot.

1. Send `/start`, `/start abc`, `/help`, `/stop` and "hei".

   ✔ Each gets the same single reply: "Tämä on yksityinen botti, joka toimii vain kutsulla." No buttons, no names, no plans. You (Eppu) get nothing.
2. Send `/start` ten times quickly.

   ✔ At most 3 replies a minute; the rest are ignored.
3. Open an already used invite link.

   ✔ The same neutral reply (a connected member who does this still gets "Kutsulinkki ei kelpaa…").
4. Tap the menu button (**Avaa**), if the account shows one.

   ✔ The app opens with only "NEIPAlle?" and "Tämä on yksityinen botti, joka toimii vain kutsulla."

## O. Delivery and "Avattu"

1. As Eppu, send a plan. Open it in your browser.

   ✔ The answers card shows "Lähetetty Telegramiin tänään klo …" and "Sam ei ole vielä avannut suunnitelmaa". The overview row says "Ei vielä avattu".
2. As Sam, open it from the bot (**Avaa**).

   ✔ Within 20 s Eppu's view shows "Sam avasi suunnitelman tänään klo …"; the overview row "Avattu tänään klo …".
3. As Sam, answer and send. As Eppu, open the plan. As Sam, open it again.

   ✔ Under her status line: "Eppu näki vastauksesi tänään klo …".
4. Block the test bot from the Sam account (Telegram: bot profile → Block), then send another plan as Eppu.

   ✔ The plan view says "Ei mennyt perille: Sam on estänyt botin. Jaa linkki itse." Settings shows "Botti estetty: käytä verkkolinkkiä"; the next send asks "Sam on estänyt botin" and offers the web link.
5. Unblock the bot and send `/start` as Sam.

   ✔ Settings shows "✓ Telegram yhdistetty" again; new plans arrive.
6. Logs: `npx wrangler tail --env staging` while doing the above.

   ✔ JSON lines like `{"ev":"dm","kind":"plan","plan":"…","member":"…","ok":true}` and `{"ev":"open",…}`: ids and outcomes only, no titles, names or tokens.

## P. Formatting (Kuvaus, option notes, lock-in note)

1. As Eppu: **Uusi suunnitelma**. In **Kuvaus**, type a word, select it and tap **B**; type another and tap **I**; select a word and tap the link button, then type the address after `https://`. Add two lines starting with `- `.

   ✔ The markers appear around the selection (`**…**`, `*…*`, `[…](https://…)`); the hint under the field lists the syntax. Near 500 characters a counter shows the *visible* length.
2. **Esikatsele**.

   ✔ Bold, italic, the link (opens in a new tab) and a bulleted list. Typing `<b>x</b>` shows it as text.
3. Add a time with a note in **Vain tälle ajalle**, e.g. `Ovet *klo 17*`. Send.
4. Telegram (Sam): the plan message.

   ✔ The description is formatted (bold, italic, ~~strikethrough~~, link as a tappable word, "•" list). No link preview card under the message. The title and buttons are plain.
5. Mini App: open the plan.

   ✔ Same formatting; tapping the link opens your browser (outside Telegram). The option note shows *klo 17* in italics.
6. Lock it in with a note like `Varaan **pöydän**: [ravintola](https://…)`.

   ✔ "🍻 Sovittu!" shows 📝 with the bold word and the link. The gold card in the app shows it formatted.
7. **Lisää kalenteriin**: open the event's notes.

   ✔ Plain text: "Varaan pöydän: ravintola (https://…)", no `**` or brackets.
8. Underscores: a description with `snake_case_name` and a link like `https://example.com/a_b_c`.

   ✔ Both shown exactly as typed (no italics), the link works.
9. On the phone, tap into Kuvaus.

   ✔ The B / I / link toolbar sits just above the keyboard while you type, and tapping a button keeps the keyboard open. It goes back in place when you leave the field.
10. **Kirjoita / Esikatsele** next to the toolbar.

   ✔ Esikatsele shows the formatted description in place of the field; Kirjoita brings the field back.
11. On a computer: Ctrl+B / Ctrl+I / Ctrl+K (⌘ on a Mac) in Kuvaus, an option note and the lock-in note.

   ✔ Same as the toolbar buttons. In the title or other fields the shortcuts do what the browser normally does.

## Q. The way back from a plan

1. As Sam, answer a plan in Telegram, then tap **Avaa suunnitelma** in Eppu's "Sam vastasi:" notice (staging: Eppu's Telegram isn't connected, so it's a browser link).

   ✔ Eppu's plan view with a back arrow; it goes to the overview with all plans.
2. As Sam, open a plan from the bot (**Avaa**) in the Mini App, both before answering and after "Sovittu!".

   ✔ A back arrow at the top (and Telegram's own back button); both go to her overview.
3. Open a plan with the link from **Jaa linkki** (a plan-scoped link) in a private browser window.

   ✔ No back arrow (that link can only open this plan); instead a small **Avaa kaikki suunnitelmat**, which opens the bot.


## R. What's still unanswered (her answer form)

Use a plan with 2–3 times and one other question.

1. Open it as Sam before answering.

   ✔ Above the button: "Vastaamatta: 3 aikaa ja 1 kysymys"; the button always says **Lähetä vastaukset**. Nothing is highlighted yet.
2. Answer one time.

   ✔ "Vastaamatta: 2 aikaa ja 1 kysymys"; the open times (dashed border) and the open question are now subtly highlighted.
3. Scroll to the top and tap the "Vastaamatta" line.

   ✔ The page scrolls to the first unanswered time and it flashes briefly.
4. Tap **Lähetä vastaukset**.

   ✔ "2 aikaa ja 1 kysymys jäi vastaamatta. Lähetetäänkö silti?" with **Jatka vastaamista** (back to the first open one) and **Lähetä silti**.
5. Answer everything.

   ✔ "Kaikki vastattu ✓" in green; sending doesn't ask anything.
6. After sending, **Muuta vastauksia** and clear one answer.

   ✔ The button says **Lähetä muutokset nyt**, the line shows what's open, and sending asks the same question.

## S. Pasting into Kuvaus

Use Eppu's builder (a new plan) in the Mini App, then once more in Safari or Chrome. Copy a long link first, for example a Finnkino event page.

1. Type `Liput: ` in Kuvaus, then paste the link (long-press → Paste).

   ✔ The link wraps onto several lines inside the field; nothing runs past the right edge. The caret blinks right after the link. Typing `X` puts it right there.
2. On a new line, type `Kino`, select it and tap the link button, then paste the link.

   ✔ `[Kino](https://…)`: the caret is after the `)`. Typing ` jee` puts it after the link, not inside the address.
3. Tap the link button with nothing selected and type an address by hand.

   ✔ The caret stays inside the `( )` while you type.
4. Paste the link about 15 times (or any long text) so the field stops growing.

   ✔ The field stops at about a third of the screen and scrolls inside; the caret stays visible above the toolbar and keyboard, and the toolbar sits right above the keyboard.
5. Put the caret in the middle of the text, tap **Esikatsele**, then **Kirjoita**.

   ✔ Back with the caret where it was.
6. When locking in a plan, repeat step 1 in its **Lisätieto** field (no toolbar there).

   ✔ Same behavior.

## T. Her own suggestions

As Eppu (web link), create a poll with two times (switch **Voi ehdottaa muuta aikaa** on) and an activity question with **Voi lisätä omia ehdotuksia** on, and send it. Then a second plan: an invite with **Lisäasetukset → Voi ehdottaa muuta aikaa** on.

1. In the test bot, open the invite DM.

   ✔ Below the answer buttons: **Ehdota muuta aikaa**, then **Avaa suunnitelma**.
2. Tap **Ehdota muuta aikaa**.

   ✔ The Mini App opens at "Joku muu aika?" with one empty time open, titled **Uusi aika** until a date is set.
3. Pick a date and time, close the Mini App, open the invite again.

   ✔ The time is still there. A time left without a date isn't kept.
4. Tap **Ehdota aika** twice more.

   ✔ Each new one starts the day after the previous; at 3 the button disappears. 🗑 removes one and the button comes back.
5. Pick today with an hour that has passed.

   ✔ "Tämä aika on jo mennyt. Valitse tuleva aika." under it; it isn't saved.
6. Open the poll, answer "Ei" to both times, add a time of your own, write a **Lisätieto**, add an **Oma ehdotus** with a place, and send.

   ✔ Eppu's notice: "💡 Sam ehdotti: …" with the time formatted, "Lisätieto: …", and "💡 Sam ehdotti: … · 📍 …".
7. As Eppu, open the poll.

   ✔ Answers: her time and option with a small speech icon and the chip **Sam ehdotti** (no 💡 in the app). Lock-in: her time first and preselected, your "Ei" times last with ✕, her option among the activities with the same chip.
8. Lock in her time and option.

   ✔ Same "🍻 Sovittu!" DM, calendar button and `.ics` as with your own; place and link are hers (or the plan's shared ones for a time).

## U. Lock-in when she says no

1. Send a poll with two times. In the test bot, answer "Ei" to both, suggest nothing, send. As Eppu, open it.

   ✔ The badge is a neutral **Ei käy** (not green "Vastattu"), also in Eppu's overview. No time list. "Sam ei päässyt ehdotettuihin aikoihin eikä ehdottanut omaa." with **Ehdota toista aikaa** and **Sulje suunnitelma**.
2. In the test bot, change one answer to "Ehkä". Wait ~20 s on Eppu's page (or reopen it).

   ✔ The lock-in is back; the "Ehkä" time is preselected, the "Ei" time is marked ✕ and not selected.
3. Tap **Lukitse**.

   ✔ "Sam vastasi Ehkä. Lukitaanko silti?" **Peruuta** keeps it open. Select the "Ei" time and **Lukitse**: "Sam vastasi Ei tähän aikaan. Lukitaanko silti?"; **Peruuta**.
4. Change the answer back to "Ei" for both. As Eppu, tap **Ehdota toista aikaa**.

   ✔ The builder opens with the same title and description and an empty time (an invite: its one time empty). The original plan is unchanged.
5. Go back to the plan and tap **Sulje suunnitelma**.

   ✔ "Suljetaanko suunnitelma?" with the plan title in bold on the next line, then "Se siirtyy kohtaan Menneet ja perutut tilalla Ei käynyt. Viestiä ei lähetetä." **Sulje suunnitelma** → the plan shows **Ei käynyt** and "Tälle ei löytynyt yhteistä aikaa.", without "Päivittyy automaattisesti"; no message in the test bot.
6. In the test bot, tap an old answer button of that plan.

   ✔ "Tähän ei voi enää vastata."
7. Both overviews.

   ✔ The plan is under **Menneet ja perutut** with a neutral **Ei käynyt** badge. In the Mini App, opening it shows the same "Ei käynyt" card, nothing to answer.
8. Send a one-time plan; answer it with a button in the test bot without opening it. As Eppu, open it.

   ✔ "Sam avasi suunnitelman …" (answering counts as opening), never "ei ole vielä avannut" once she has answered.
9. Expiry (once, optional): a plan whose times (and her suggestions) have all passed becomes **Vanhentunut** after the next 05:00 UTC run, with no messages.

## V. Reminders in Telegram

Your Telegram is Sam here (Eppu uses the web link without Telegram, so the plan view says Eppu gets none). Reminders come from the 2-minute cron: allow up to ~2 minutes after the moment.

1. In the test bot's Mini App, **⚙ Asetukset**.

   ✔ **Muistutukset Telegramissa** on, **Samana aamuna klo 9** selected (the default). With two chips selected the others are disabled. The switch off hides the timing.
2. As Eppu, a new invite starting **about 1 h 15 min from now**. **Lisäasetukset → Muistutus**: only **1 h ennen**; **Kenelle: Molemmat**. Send it; in the test bot tap the yes button (auto-confirm).

   ✔ Eppu's plan view, under the card: **Muistutukset** (bell icon, no ⏰) with "… klo HH.MM · Muistutetaan: Sam" and "Telegramiasi ei ole yhdistetty, joten sinulle ei tule muistutuksia."
3. Wait until an hour before the start.

   ✔ The test bot: "⏰ 1 tunnin päästä: **title**", "🗓 klo …", place and link lines, **Avaa suunnitelma** and **Muistutusasetukset**. Only once. Eppu's plan view: "✓ lähetetty". **Muistutusasetukset** opens the plan in the Mini App with ⚙ Asetukset over it at the reminders; closing it leaves you on the plan.
4. **Muuta** → add **2 h ennen** → **Tallenna**.

   ✔ "Muistutukset tallennettu". 2 h before shows "ei lähetetä: aika oli jo mennyt"; 1 h stays "✓ lähetetty". No new message.
5. In the Mini App switch the language to English; lock in another plan the same way.

   ✔ "⏰ In 1 hour: **title**", button **Open plan**. Switch back to Finnish.
6. Lock in a plan that starts **in 30 min** with **1 h ennen**.

   ✔ "ei lähetetä: aika oli jo mennyt"; no message (never late).
7. Lock in one more (start in ~1 h 15 min, 1 h ennen) and **Peru suunnitelma** before the hour.

   ✔ No reminder.
8. In the Mini App, open a locked-in plan (her "Sovittu!" card).

   ✔ Below the gold card, a **Muistutukset** card (bell icon): "Muistutus: … klo …", **Muistuta minua** (on) and **Asetukset** (gear icon). Switching it off: "Ei muistutuksia tästä suunnitelmasta.", Eppu's plan view: "Sam on ohittanut tämän muistutuksen.", and no reminder for her. Switch it back on. With no reminder ahead there's only the line, no switch. In the Mini App the page has no back arrow of its own (Telegram's back button).
9. In the test bot send `/asetukset` (and `/help`).

   ✔ "Asetukset: muistutukset ja kieli." with **Avaa asetukset** (⚙ in the Mini App, at the reminders); `/help` lists `/asetukset`. After `/start`, the bot's command menu (the / button) shows `/asetukset`.
10. Open a plan straight from a bot button (not via the overview), open ⚙ from its **Muistutukset** card and close it (Sulje, then again with Telegram's back button).

   ✔ Back on the same plan at the same place each time, never the overview.
11. In the Mini App **⚙ Asetukset** turn reminders off; lock in another plan as in step 2.

   ✔ Eppu's plan view: "Sam on laittanut muistutukset pois.", her card: "Ei muistutuksia: olet laittanut muistutukset pois.", and no message. Turn them back on.

## W. The chats follow the plan

Your Telegram is Sam here; Eppu uses the web link (so Eppu's notices go to the staging fallback chat, if one is set).

1. Send a one-time plan; in the test bot answer **Kyllä**. As Eppu, lock it in.

   ✔ The original "🍺 Eppu ehdottaa" message disappears from the test bot; "🍻 Sovittu!" stays.
2. **Vaihda aikaa** → save a new time.

   ✔ The old "🍻 Sovittu!" disappears; only "Uusi aika:" remains.
3. **Peru suunnitelma**.

   ✔ "Uusi aika:" disappears; "Peruttu:" stays, with **Poista kalenterista** and **Avaa suunnitelma**.
4. **iOS check (decides whether the button stays):** before step 3, add the event to your calendar from "Lisää kalenteriin". After step 3, tap **Poista kalenterista**.

   ✔ Note what iOS does: removes the event, marks it cancelled, offers to add a copy, or nothing useful. Tell me; if it doesn't help, the button goes.
5. Send another plan, lock it in, then **⋯ → Poista** while its time is still ahead.

   ✔ The test bot gets "Peruttu:" (the event can still be removed from the calendar with its button); the other messages of the plan disappear; the plan is gone from both apps.
6. Send a plan and **Poista** it before anyone answers.

   ✔ Its message disappears from the test bot; nothing new arrives.
7. Send a plan, then **Sulje suunnitelma** (all "Ei" first) or let one expire.

   ✔ The message stays but its answer buttons go; **Avaa suunnitelma** still opens the "Ei käynyt" / "Vanhentunut" card.
8. Tap an answer button on an old message of a deleted or finished plan (e.g. from before this release).

   ✔ A short popup ("Tätä suunnitelmaa ei enää ole." / "Tähän ei voi enää vastata.") and that message's buttons go.
9. With a reminder received (section V), wait until the plan has ended.

   ✔ The reminder message disappears within a couple of minutes (the "Sovittu!" one stays as a memory).

Messages older than 48 hours can't be deleted by a bot: they are edited to a short line instead ("Tästä on sovittu, katso uusin viesti.", "Peruttu.", …) without buttons.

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

## Branches

- **`staging`**: what is on staging. New work is committed here, deployed with `npm run staging:deploy` and pushed, so it lives on GitHub (and CI runs on it) before it reaches production.
- **`master`**: only what is in production.

### Guards

- **`npm run deploy`** (production) runs `scripts/deploy-guard.mjs` first and refuses, with the reason, unless you're on `master`, the working tree is clean (untracked files count too: wrangler uploads `public/` as it is on disk) and `master` is exactly `origin/master` (it fetches first). So production only ever gets what's merged and pushed.
- **`npm run db:migrate:remote`** (the production database) runs the same checks, then asks you to type the database's name (`dates`) before wrangler applies anything. Without a terminal it refuses.
- **`npm run staging:deploy`** only warns when you're not on `staging` and deploys anyway (handy for trying a branch).
- Plain `npx wrangler deploy` skips the guard: use the npm scripts.

### Each round

1. Work on `staging`: commit, `npm run staging:deploy`, `git push`. CI runs on the push.
2. For bigger features, optionally a pull request **staging → master** with a short summary and the test / CI result, to review the diff on GitHub:

   ```bash
   gh pr create --base master --head staging --title "…" --body "…"
   ```

   Further pushes to `staging` update the same PR.
3. After the phone test passes (or, for a small change, once it looks right on staging): **`npm run release`**. It
   1. fast-forwards `master` to `staging` (no merge commit),
   2. pushes `master` (GitHub marks the PR, if any, as merged),
   3. runs the guarded `npm run db:migrate:remote` only if production has pending migrations (type `dates` to confirm),
   4. runs the guarded `npm run deploy`,
   5. pushes `staging` and switches back to it.

   It stops at the first failing step with the reason. Running it again is safe: steps already done change nothing. The migration needs you at a terminal to confirm; without one it stops before deploying.

   By hand, the same thing is:

   ```bash
   git switch master
   git merge --ff-only staging
   git push origin master
   npm run db:migrate:remote       # only if there are new migrations (before the code)
   npm run deploy
   git switch staging
   ```

   Don't use the PR's merge button: it would add a merge commit to `master` that `staging` doesn't have.

If `--ff-only` refuses, `master` got a commit of its own (a hotfix): run `git switch staging && git merge master` first, test, then merge again.
