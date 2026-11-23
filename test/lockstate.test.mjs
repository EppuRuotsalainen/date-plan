// When is there nothing to lock in, and when has a plan expired? (shared/plan.js, no server)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nothingLockable, allTimesPassed, timeChoices } from '../public/js/shared/plan.js';

const tz = 'Europe/Helsinki';
const now = Date.UTC(2026, 11, 10, 10, 0); // Thu 10.12.2026 12:00 in Helsinki
const opts = { tz, now };
const poll = { questions: [
  { id: 't', kind: 'time', allowOther: true, options: [{ id: 'a', date: '2026-12-12', start: '18:00' }, { id: 'b', date: '2026-12-13', start: '12:00' }] },
  { id: 'act', kind: 'choice', role: 'activity', options: [{ id: 'o1', label: 'Sauna' }] }] };
const invite = { type: 'invite', questions: [{ id: 'q', kind: 'time', allowOther: true, options: [{ id: 's', date: '2026-12-12', start: '18:00' }],
  replies: [{ id: 'y', label: 'Joo', tag: 'yes' }, { id: 'm', label: 'Ehkä', tag: 'maybe' }, { id: 'n', label: 'Ei käy', tag: 'no' }] }] };
const future = { id: 'h1', date: '2026-12-14', start: '18:00' };
const past = { id: 'h2', date: '2026-12-09', start: '18:00' };
const allNo = { slots: { a: 'no', b: 'no' } };

test('no to every time + her suggested time ahead → lockable, her time is a choice', () => {
  const answers = { t: { ...allNo, sug: [future] } };
  assert.equal(nothingLockable(poll, answers, opts), false);
  assert.deepEqual(timeChoices(poll, answers, opts).filter((c) => c.suggested).map((c) => [c.id, c.past]), [['h1', false]]);
  assert.equal(nothingLockable(invite, { q: { reply: 'n', slots: { s: 'no' }, sug: [future] } }, opts), false, 'invite too');
});

test('no to every time + nothing suggested → nothing lockable', () => {
  assert.equal(nothingLockable(poll, { t: allNo }, opts), true);
  assert.equal(nothingLockable(invite, { q: { reply: 'n', slots: { s: 'no' } } }, opts), true, 'invite: a no-tagged button');
});

test('no to every time + her suggestion already in the past → nothing lockable', () => {
  assert.equal(nothingLockable(poll, { t: { ...allNo, sug: [past] } }, opts), true);
  assert.equal(nothingLockable(poll, { t: { ...allNo, sug: [past, future] } }, opts), false, 'one still ahead is enough');
});

test('anything other than "no" everywhere stays lockable (maybe, yes, unanswered, no answers yet)', () => {
  assert.equal(nothingLockable(poll, { t: { slots: { a: 'no', b: 'maybe' } } }, opts), false);
  assert.equal(nothingLockable(poll, { t: { slots: { a: 'no' } } }, opts), false, 'one unanswered');
  assert.equal(nothingLockable(poll, {}, opts), false);
  assert.equal(nothingLockable(invite, { q: { reply: 'm', slots: { s: 'maybe' } } }, opts), false);
  assert.equal(nothingLockable({ questions: [poll.questions[1]] }, {}, opts), false, 'no time question at all');
});

test('expired: every time (mine and hers) has started; her later suggestion keeps it open; no times never expire', () => {
  const after = Date.UTC(2026, 11, 13, 12, 0); // Sun 13.12. 14:00: both of my times have started
  assert.equal(allTimesPassed(poll, {}, { tz, now: after }), true);
  assert.equal(allTimesPassed(poll, { t: { sug: [future] } }, { tz, now: after }), false, 'her 14.12. is still ahead');
  assert.equal(allTimesPassed(poll, { t: { sug: [past] } }, { tz, now: after }), true);
  assert.equal(allTimesPassed(poll, {}, opts), false, 'still ahead');
  assert.equal(allTimesPassed({ questions: [poll.questions[1]] }, {}, { tz, now: after }), false);
  // "passed" = the start time, in the pair's timezone (12.12. 18:00 Helsinki = 16:00 UTC)
  const inv = (t) => allTimesPassed(invite, {}, { tz, now: Date.UTC(2026, 11, 12, 16, t) });
  assert.deepEqual([inv(0), inv(1)], [false, true], "at 18.00 sharp not yet, a minute later yes");
});
