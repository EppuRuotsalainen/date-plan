# Roadmap

What's next for NEIPAlle?, in order. **Small** and **bigger** follow [CLAUDE.md](CLAUDE.md): bigger features (data model, lock-in, Telegram flows, anything new for Sam) start with a proposal and get a phone test; small ones go straight to staging.

## Next

1. **Her own proposals** *(bigger)*: she gets the builder, sends plans to me, and I answer. Roles are already per plan; her suggestions use the builder's editors.
2. **Ideat** *(bigger)*: one shared list combining favorites (reusable activities with place and link) and a "joskus" bucket list (one-off ideas). Either member can add; one tap turns an item into a plan.
3. **History** *(small)*: a timeline of past confirmed plans.
4. **Availability** *(bigger)*: she marks her free evenings, and I see the overlap before proposing.

## Later

- **Shared calendar feed** *(bigger)*: a subscription link with every confirmed plan, instead of adding them one by one.
- **Countdown** *(small)*: "3 päivää" on upcoming plans.
- **Surprise mode** *(bigger)*: lock in a plan without revealing the details until it starts.
- **Overnight times** *(bigger)*: allow an end time on the next day (e.g. 22.00–01.00) via a "päättyy seuraavana päivänä" option in the time editors.

## Maybe

- **Per-plan checklist** *(bigger)*: things to bring or book.
- **Yearly recap** *(small)*: the year's plans in one view.
- **Swipe game** *(bigger)*: both swipe through ideas; matches become plans.
- **Weather** *(bigger)*: the forecast on upcoming plans.
- **Home-screen app (PWA)** *(small)*: install to the home screen, the app shell offline.
- **"Miten meni?"** *(bigger)*: a short check-in after the date.
- **Photos** *(bigger)*: pictures on past plans (storage must stay within the free limits).
- **Group plans** *(bigger)*: plans with more than two people.

## Done

- **Reminders in Telegram** *(small)*: Telegram reminders for confirmed plans, from the 2-minute cron. Up to two per plan ("Edellisenä iltana klo 18", "Samana aamuna klo 9" by default, 2 h or 1 h before), to both members or one; never sent late. Follow-ups:
  - the answering member's Muistutukset card with a "Muistuta minua" switch for each plan;
  - ⚙ Asetukset (reminders and language) over the current page, `/asetukset` in the bot, and a "Muistutusasetukset" button on reminder messages;
  - reminder messages: "⏰ Tänään: {title}" / "⏰ Huomenna: {title}" with the time on its own 🗓 line;
  - Telegram chats follow the plan: outdated plan messages, older times, reminders and notices are deleted when Telegram allows it (under 48 h) or edited to a short neutral line.
