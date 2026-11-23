// Reminders in Telegram ("⏰ Huomenna: … klo 18.00"), sent by the 2-minute cron.
// Nothing is scheduled ahead: each run looks at the locked-in plans starting within LOOKAHEAD_MS,
// works out what is due now (public/js/shared/reminders.js, the same rules the plan view shows)
// and claims each reminder in reminder_log before sending it, so none goes out twice.
// Reschedule (new confirm_seq), cancel (not 'confirmed' any more) and a member turning reminders
// off need no clean-up: the next run computes from the current state.
import * as db from './db.js';
import { reminderSchedule, dueAction, LOOKAHEAD_MS, planReminders, memberState, memberReminderInfo } from '../public/js/shared/reminders.js';
import { fmtTime, fmtSlot, slotRange } from '../public/js/shared/fmt.js';
import { tFor, memberLang } from './i18n.js';
import { escHtml, miniAppUrl } from './messages.js';
import { sendHtml, openButton } from './telegram/bot.js';
import { afterSend } from './telegram/deliver.js';
import { log } from './log.js';
import { track } from './telegram/sync.js';

const parse = (s, d = null) => { try { return s ? (typeof s === 'string' ? JSON.parse(s) : s) : d; } catch { return d; } };

/**
 * "⏰ Huomenna: <b>title</b> klo 18.00–21.00", then the 🗓 time line (with the date for "Huomenna",
 * like other plan messages), the activity, 📍 place and 🔗 link (recipient's language).
 */
export function reminderText(t, title, c, kind) {
  const b = `<b>${escHtml(title)}</b>`;
  const time = escHtml(fmtTime(t.lang, c.start) + (c.end ? `–${fmtTime(t.lang, c.end)}` : ''));
  const head = kind === 'eve18' ? t('rem.tomorrow', { title: b, time })
    : kind === 'morn9' ? t('rem.today', { title: b, time })
      : t('rem.inHours', { n: kind === '2h' ? 2 : 1, title: b });
  const range = c.end ? t('fmt.timeRange', { start: fmtTime(t.lang, c.start), end: fmtTime(t.lang, c.end) }) : t('fmt.time', { time: fmtTime(t.lang, c.start) });
  const lines = [`⏰ ${head}`, `🗓 ${escHtml(kind === 'eve18' ? fmtSlot(t, t.lang, c) : range)}`];
  if (c.activity) lines.push(t('tg.activity', { activity: escHtml(c.activity) }));
  if (c.place) lines.push(`📍 ${escHtml(c.place)}`);
  if (c.link) lines.push(`🔗 ${escHtml(c.link)}`);
  return lines.join('\n');
}

// optedOut: from the cron query (no_remind, comma-separated) or given by the caller (p.optedOut)
const planOf = (p) => ({
  creatorId: p.creator_id, confirmed: parse(p.confirmed), confirmedAt: p.confirmed_at, body: parse(p.body, {}),
  optedOut: p.optedOut || (p.no_remind ? String(p.no_remind).split(',') : []),
});

/** The 2-minute cron: send what is due. Returns how many went out. */
export async function dueReminders(env, now = Date.now()) {
  const rows = await db.upcomingConfirmed(env.DB, now, now + LOOKAHEAD_MS);
  let sent = 0;
  for (const p of rows) {
    const plan = planOf(p);
    const tz = p.tz || env.TZ || 'Europe/Helsinki';
    if (!reminderSchedule(plan, [], tz).some((it) => dueAction(it, now))) continue; // nothing due: no member reads
    const members = await db.pairMembersByPair(env.DB, p.pair_id);
    for (const it of reminderSchedule(plan, members, tz, { bot: !!env.TG_BOT_TOKEN })) {
      const action = dueAction(it, now);
      if (!action) continue;
      for (const id of it.to) {
        const m = members.find((x) => x.id === id);
        const key = { planId: p.id, memberId: id, kind: it.kind, seq: p.confirm_seq };
        if (!(await db.claimReminder(env.DB, { ...key, status: action === 'send' ? 'sending' : 'missed', now }))) continue; // done before
        if (action === 'missed') { log('reminder', { plan: p.id, member: id, kind: it.kind, ok: false, reason: 'late' }); continue; }
        const t = tFor(memberLang(env, m));
        const r = await sendHtml(env, m.tg_chat_id, reminderText(t, p.title, plan.confirmed, it.kind), { inline_keyboard: [
          [openButton(t, env, null, p.id)],
          [{ text: t('rem.settingsBtn'), web_app: { url: `${miniAppUrl(env, null, p.id)}&s=settings` } }], // ⚙ open at the reminders
        ] });
        const res = await afterSend(env, m, r, { plan: p.id, kind: 'reminder' });
        // removed by the 2-minute cron once the plan has ended (sync.js → cleanEndedReminders)
        await track(env, r, { chatId: m.tg_chat_id, planId: p.id, memberId: id, kind: 'reminder', seq: p.confirm_seq, endsAt: slotRange(plan.confirmed, tz).end });
        await db.setReminderStatus(env.DB, { ...key, status: res.ok ? 'sent' : res.reason === 'blocked' ? 'blocked' : 'failed', now: Date.now() });
        if (res.ok) sent++;
      }
    }
  }
  return sent;
}

/**
 * For my plan view: the plan's settings, each reminder (time, who it goes to, what was done) and
 * each member's state (included by "Kenelle", and whether they can get reminders at all).
 */
export async function reminderView(env, p, members, tz) {
  const plan = planOf(p);
  const bot = !!env.TG_BOT_TOKEN;
  const done = await db.reminderLog(env.DB, p.id, p.confirm_seq);
  const settings = planReminders(plan.body);
  return {
    at: settings.at,
    who: settings.who,
    items: reminderSchedule(plan, members, tz, { bot }).map((it) => ({
      kind: it.kind, at: it.at, skip: it.skip, to: it.to,
      done: Object.fromEntries(done.filter((d) => d.kind === it.kind).map((d) => [d.member_id, d.status])),
    })),
    members: members.map((m) => {
      const state = memberState(m, { bot });
      return {
        id: m.id,
        included: settings.who === 'both' || (settings.who === 'creator') === (m.id === p.creator_id),
        state: state === 'ok' && plan.optedOut.includes(m.id) ? 'opted_out' : state, // "Sam on ohittanut tämän muistutuksen"
      };
    }),
  };
}

/** One member's own view (the answering member's card): upcoming reminders, or why there are none. */
export function myReminderView(env, p, members, memberId, tz) {
  return memberReminderInfo(planOf(p), members, memberId, tz, { bot: !!env.TG_BOT_TOKEN });
}
