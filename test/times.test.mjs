// A time's end must be after its start: shifting with the start, and the server refusing the rest. No server.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shiftedEnd, endBeforeStart, badTimes } from '../public/js/shared/plan.js';
import { validatePlan, validateAnswers } from '../src/validate.js';

test('moving the start moves the end by the same amount (same duration); never past midnight', () => {
  assert.equal(shiftedEnd('21:00', '18:00', '19:30'), '22:30');
  assert.equal(shiftedEnd('18:30', '17:40', '17:10'), '18:00', 'earlier too');
  assert.equal(shiftedEnd('23:00', '21:00', '23:30'), null, 'would pass midnight: the end stays');
  assert.equal(shiftedEnd('', '18:00', '19:00'), null, 'no end, nothing to move');
  assert.equal(shiftedEnd('21:00', '', '19:00'), null, 'no start before');
});

test('end before (or at) the start is spotted', () => {
  assert.equal(endBeforeStart({ start: '18:31', end: '18:30' }), true);
  assert.equal(endBeforeStart({ start: '18:30', end: '18:30' }), true, 'equal counts');
  assert.equal(endBeforeStart({ start: '18:30', end: '18:31' }), false);
  assert.equal(endBeforeStart({ start: '18:30' }), false, 'no end is fine');
  assert.equal(badTimes({ questions: [{ kind: 'time', options: [{ start: '18:00', end: '20:00' }, { start: '19:00', end: '19:00' }] }] }), true);
});

test('the server refuses end ≤ start in plans (drafts and sent) and in her suggestions', () => {
  const plan = (o) => ({ lang: 'fi', title: 'x', body: { note: '', answerBy: '', questions: [{ id: 't1', kind: 'time', options: [{ id: 's1', date: '2026-12-04', ...o }] }] } });
  for (const strict of [true, false]) {
    assert.throws(() => validatePlan(plan({ start: '18:31', end: '18:30' }), { strict }), (e) => e.status === 400 && e.extra.field === 'q0.o0.end');
    assert.throws(() => validatePlan(plan({ start: '18:30', end: '18:30' }), { strict }), (e) => e.status === 400);
    assert.equal(validatePlan(plan({ start: '18:30', end: '18:31' }), { strict }).body.questions[0].options[0].end, '18:31');
  }
  assert.equal(validatePlan(plan({ start: '', end: '18:30' }), { strict: false }).body.questions[0].options[0].end, '18:30', 'a draft without a start yet');
  const body = { questions: [{ id: 't1', kind: 'time', allowOther: true, options: [] }] };
  assert.throws(() => validateAnswers(body, { t1: { sug: [{ id: 'hs1', date: '2026-12-20', start: '20:00', end: '19:00' }] } }, { now: Date.UTC(2026, 11, 1) }), (e) => e.status === 400);
});
