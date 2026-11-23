// Reminder timing and who gets them (public/js/shared/reminders.js), no server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reminderMoment, reminderSchedule, dueAction, memberReminders, planReminders, memberState, memberReminderInfo, LATE_GRACE_MS } from '../public/js/shared/reminders.js';

const tz = 'Europe/Helsinki';
const Z = (iso) => Date.parse(iso);
const E = { id: 'e', reminders: null, tg_chat_id: 1, tg_dm: 1 };
const A = { id: 'a', reminders: null, tg_chat_id: 2, tg_dm: 1 };
const plan = (c, reminders, over = {}) => ({ creatorId: 'e', confirmed: c, confirmedAt: Z('2026-12-01T10:00:00Z'), body: reminders ? { reminders } : {}, ...over });

test('moments: the evening before at 18, the same morning at 9, 2 h and 1 h before (pair time zone)', () => {
  const c = { date: '2026-12-12', start: '19:00' }; // EET = UTC+2
  assert.equal(reminderMoment('eve18', c, tz), Z('2026-12-11T16:00:00Z'));
  assert.equal(reminderMoment('morn9', c, tz), Z('2026-12-12T07:00:00Z'));
  assert.equal(reminderMoment('2h', c, tz), Z('2026-12-12T15:00:00Z'));
  assert.equal(reminderMoment('1h', c, tz), Z('2026-12-12T16:00:00Z'));
});

test('daylight saving: 29.3.2026 clocks go forward; local times stay local', () => {
  const c = { date: '2026-03-29', start: '18:00' }; // EEST = UTC+3 from 04:00 that morning
  assert.equal(reminderMoment('eve18', c, tz), Z('2026-03-28T16:00:00Z'), 'still EET the evening before');
  assert.equal(reminderMoment('morn9', c, tz), Z('2026-03-29T06:00:00Z'));
  assert.equal(reminderMoment('2h', c, tz), Z('2026-03-29T13:00:00Z'));
});

test('schedule: time order; same minute → one reminder; at/after the start or before the lock-in → never sent', () => {
  const both = plan({ date: '2026-12-12', start: '11:00' }, { at: ['morn9', '2h'], who: 'both' });
  const s = reminderSchedule(both, [E, A], tz);
  assert.deepEqual(s.map((x) => x.kind), ['morn9'], '09:00 twice → one message');
  assert.deepEqual(s[0].to, ['e', 'a']);

  const early = reminderSchedule(plan({ date: '2026-12-12', start: '08:00' }, { at: ['eve18', 'morn9'], who: 'both' }), [E, A], tz);
  assert.deepEqual(early.map((x) => [x.kind, x.skip]), [['eve18', null], ['morn9', 'after_start']]);

  // locked in at 19:00 the evening before: "the evening before" is skipped, "1 h before" isn't
  const late = plan({ date: '2026-12-12', start: '19:00' }, { at: ['eve18', '1h'], who: 'both' }, { confirmedAt: Z('2026-12-11T17:00:00Z') });
  assert.deepEqual(reminderSchedule(late, [E, A], tz).map((x) => [x.kind, x.skip]), [['eve18', 'passed'], ['1h', null]]);
  // reminders changed later ("Muuta"): a moment before the change isn't sent late either
  const changed = plan({ date: '2026-12-12', start: '19:00' }, { at: ['eve18'], who: 'both', changedAt: Z('2026-12-11T16:30:00Z') });
  assert.equal(reminderSchedule(changed, [E, A], tz)[0].skip, 'passed');

  assert.deepEqual(reminderSchedule(plan({ date: '2026-12-12', start: '19:00' }, { at: [], who: 'both' }), [E, A], tz), [], 'no presets: none');
});

test('who: both / only the creator / only the answerer; your own "off", no Telegram or /stop always win', () => {
  const c = { date: '2026-12-12', start: '19:00' };
  const to = (who, members = [E, A]) => reminderSchedule(plan(c, { at: ['eve18'], who }), members, tz)[0].to;
  assert.deepEqual(to('both'), ['e', 'a']);
  assert.deepEqual(to('creator'), ['e']);
  assert.deepEqual(to('answerer'), ['a']);
  const off = { ...A, reminders: JSON.stringify({ on: false, at: ['eve18'] }) };
  assert.deepEqual(to('both', [E, off]), ['e'], 'her own off wins over the plan');
  assert.deepEqual(to('answerer', [E, off]), [], 'nobody');
  assert.deepEqual(to('both', [E, { ...A, tg_chat_id: null }]), ['e']);
  assert.deepEqual(to('both', [E, { ...A, tg_dm: 0 }]), ['e'], '/stop');
  assert.deepEqual(reminderSchedule(plan(c, { at: ['eve18'], who: 'both' }), [E, A], tz, { bot: false })[0].to, [], 'no bot configured');
  assert.deepEqual([memberState(off), memberState({ ...A, tg_chat_id: null }), memberState({ ...A, tg_dm: 0 }), memberState(A)], ['off', 'no_tg', 'paused', 'ok']);
});

test('due now: on time and up to 20 min late; later is "missed"; skipped ones never', () => {
  const it = { at: Z('2026-12-11T16:00:00Z'), skip: null };
  assert.equal(dueAction(it, it.at - 1), null);
  assert.equal(dueAction(it, it.at), 'send');
  assert.equal(dueAction(it, it.at + LATE_GRACE_MS), 'send');
  assert.equal(dueAction(it, it.at + LATE_GRACE_MS + 1), 'missed');
  assert.equal(dueAction({ ...it, skip: 'passed' }, it.at), null);
});

test('defaults: members on with "the same morning at 9"; plans from before reminders: the same morning, both', () => {
  assert.deepEqual(memberReminders(null), { on: true, at: ['morn9'] });
  assert.deepEqual(memberReminders('{"on":false,"at":["1h","morn9"]}'), { on: false, at: ['morn9', '1h'] }, 'presets in their own order');
  assert.deepEqual(planReminders({}), { at: ['morn9'], who: 'both' });
  assert.deepEqual(planReminders({ reminders: { at: ['eve18'], who: 'both' } }), { at: ['eve18'], who: 'both' }, 'a stored setting is kept');
  assert.deepEqual(planReminders({ reminders: { at: ['2h'], who: 'creator' } }), { at: ['2h'], who: 'creator' });
  assert.deepEqual(planReminders({ reminders: { at: ['eve18', 'morn9', '2h'], who: 'x' } }), { at: ['eve18', 'morn9'], who: 'both' }, 'never more than 2');
});

test('"Ei muistutusta minulle": one member skips one plan; the other still gets it', () => {
  const c = { date: '2026-12-12', start: '19:00' };
  const p = plan(c, { at: ['eve18'], who: 'both' }, { optedOut: ['a'] });
  assert.deepEqual(reminderSchedule(p, [E, A], tz)[0].to, ['e']);
});

test('a member\'s own view (member-neutral): upcoming times, or why none; "Muistuta minua" only with reminders ahead', () => {
  const c = { date: '2026-12-12', start: '19:00' };
  const now = Z('2026-12-10T10:00:00Z');
  const info = (p, members, id) => memberReminderInfo(p, members, id, tz, { now });
  const base = plan(c, { at: ['eve18', '1h'], who: 'both' });
  assert.deepEqual(info(base, [E, A], 'a'), { state: 'ok', upcoming: [Z('2026-12-11T16:00:00Z'), Z('2026-12-12T16:00:00Z')], canToggle: true });
  assert.deepEqual(info(base, [E, A], 'e').state, 'ok', 'the same for the creator');
  assert.deepEqual(info(plan(c, { at: ['eve18'], who: 'creator' }), [E, A], 'a'), { state: 'not_included', upcoming: [], canToggle: false });
  assert.deepEqual(info(plan(c, { at: ['eve18'], who: 'answerer' }), [E, A], 'e').state, 'not_included', 'and the other way round');
  assert.deepEqual(info(base, [E, { ...A, reminders: '{"on":false,"at":["eve18"]}' }], 'a'), { state: 'off', upcoming: [], canToggle: false });
  assert.equal(info(base, [E, { ...A, tg_chat_id: null }], 'a').state, 'no_tg');
  assert.equal(info(base, [E, { ...A, tg_dm: 0 }], 'a').state, 'paused');
  assert.deepEqual(info({ ...base, optedOut: ['a'] }, [E, A], 'a'), { state: 'opted_out', upcoming: [], canToggle: true }, 'switched off: the switch stays, to turn it back on');
  assert.deepEqual(memberReminderInfo(base, [E, A], 'a', tz, { now: Z('2026-12-12T17:00:00Z') }), { state: 'ok', upcoming: [], canToggle: false }, 'nothing ahead: no switch');
  assert.deepEqual(memberReminderInfo(base, [E, A], 'a', tz, { now: Z('2026-12-12T10:00:00Z') }).upcoming, [Z('2026-12-12T16:00:00Z')], 'passed ones drop off');
});
