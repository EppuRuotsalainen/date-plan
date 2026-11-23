// The unanswered counter: one item per time slot without an answer, plus one per other question
// without a choice or own text; and the progress / confirm phrases with proper plural forms.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { unansweredItems, unansweredSummary, unansweredCount } from '../public/js/shared/plan.js';
import { makeT } from '../public/js/shared/i18n.js';

const body = { questions: [
  { id: 't', kind: 'time', allowOther: true, options: [{ id: 'a', date: '2026-12-05', start: '12:00' }, { id: 'b', date: '2026-12-06', start: '14:00' }, { id: 'c', date: '2026-12-06', start: '18:00' }] },
  { id: 'act', kind: 'choice', role: 'activity', allowOther: true, options: [{ id: 'o1', label: 'Sauna' }] },
  { id: 'food', kind: 'choice', multi: true, options: [{ id: 'f1', label: 'Pizza' }] },
  { id: 'empty', kind: 'choice', options: [] }, // nothing to answer: not counted
] };

test('each unanswered time slot counts separately, plus each unanswered question', () => {
  assert.deepEqual(unansweredSummary(body, {}).times, 3);
  assert.deepEqual(unansweredSummary(body, {}).questions, 2);
  assert.equal(unansweredCount(body, {}), 5);
  const some = { t: { slots: { a: 'yes', c: 'no' } }, act: { other: 'Keilailu?' } };
  const s = unansweredSummary(body, some);
  assert.deepEqual([s.times, s.questions], [1, 1]);
  assert.deepEqual(s.items, [{ kind: 'time', qId: 't', slotId: 'b' }, { kind: 'question', qId: 'food' }], 'in page order: the first is where "tap to scroll" goes');
  const all = { t: { slots: { a: 'yes', b: 'maybe', c: 'no' } }, act: { sel: ['o1'] }, food: { sel: ['f1'] } };
  assert.equal(unansweredCount(body, all), 0);
  // her own time suggestion doesn't answer the listed times
  assert.equal(unansweredSummary(body, { t: { other: 'Ma klo 18?' } }).times, 3);
  assert.equal(unansweredSummary(body, { t: { sug: [{ id: 'x1', date: '2026-12-07', start: '18:00' }] } }).times, 3);
  // her own option answers a choice question; suggested times answer a time question with only "another time"
  assert.equal(unansweredSummary(body, { act: { own: [{ id: 'x2', label: 'Keilailu' }] } }).questions, 1);
  const onlyOther = { questions: [{ id: 'q', kind: 'time', allowOther: true, options: [] }] };
  assert.equal(unansweredCount(onlyOther, {}), 1);
  assert.equal(unansweredCount(onlyOther, { q: { sug: [{ id: 'x3', date: '2026-12-07', start: '18:00' }] } }), 0);
  // an invite: its one reply
  const invite = { type: 'invite', questions: [{ id: 'q1', kind: 'time', options: [{ id: 's1' }], replies: [{ id: 'r1', label: 'Joo', tag: 'yes' }] }] };
  assert.deepEqual(unansweredItems(invite, {}), [{ kind: 'question', qId: 'q1' }]);
  assert.equal(unansweredCount(invite, { q1: { reply: 'r1', slots: { s1: 'yes' } } }), 0);
});

test('phrases: proper singular / plural in Finnish and English', () => {
  const load = (l) => makeT(JSON.parse(readFileSync(new URL(`../public/i18n/${l}.json`, import.meta.url), 'utf8')), null, l);
  const list = (t, times, questions) => [times && t('a.leftTimes', { n: times }), questions && t('a.leftQuestions', { n: questions })].filter(Boolean).join(` ${t('a.and')} `);
  const fi = load('fi'), en = load('en');
  assert.equal(fi('a.left', { list: list(fi, 2, 1) }), 'Vastaamatta: 2 aikaa ja 1 kysymys');
  assert.equal(fi('a.left', { list: list(fi, 1, 2) }), 'Vastaamatta: 1 aika ja 2 kysymystä');
  assert.equal(fi('a.confirmLeft', { list: list(fi, 2, 0) }), '2 aikaa jäi vastaamatta. Lähetetäänkö silti?');
  assert.equal(en('a.left', { list: list(en, 1, 1) }), 'Not answered: 1 time and 1 question');
  assert.equal(en('a.left', { list: list(en, 2, 3) }), 'Not answered: 2 times and 3 questions');
  assert.equal(fi('a.allAnswered'), 'Kaikki vastattu ✓');
  assert.equal(fi('a.send'), 'Lähetä vastaukset');
  assert.equal(en('a.send'), 'Send answers');
});
