// Reminder message text (src/reminders.js → reminderText), no server: every kind, both languages.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { registerHooks } from 'node:module';

// The Worker imports the i18n JSON files plainly (wrangler bundles them); let Node load them too.
registerHooks({
  load(url, ctx, next) {
    if (url.endsWith('.json')) return { format: 'module', source: `export default ${readFileSync(new URL(url), 'utf8')};`, shortCircuit: true };
    return next(url, ctx);
  },
});
const { reminderText } = await import('../src/reminders.js');
const { tFor } = await import('../src/i18n.js');
const fi = tFor('fi'), en = tFor('en');
const c = { date: '2026-12-04', start: '17:40', end: '18:30', activity: 'Keilailu', place: 'Tali', link: 'https://ex.com/a' };

test('the time only on the 🗓 line: date and time for "Huomenna", the time for the others', () => {
  assert.equal(reminderText(fi, 'Ilta <3', c, 'eve18'),
    '⏰ Huomenna: <b>Ilta &lt;3</b>\n🗓 pe 4.12. klo 17.40–18.30\nTekeminen: Keilailu\n📍 Tali\n🔗 https://ex.com/a');
  assert.equal(reminderText(fi, 'Ilta', c, 'morn9').split('\n').slice(0, 2).join('\n'), '⏰ Tänään: <b>Ilta</b>\n🗓 klo 17.40–18.30');
  assert.equal(reminderText(fi, 'Ilta', c, '2h').split('\n')[0], '⏰ 2 tunnin päästä: <b>Ilta</b>');
  assert.equal(reminderText(fi, 'Ilta', { ...c, end: null }, '1h').split('\n').slice(0, 2).join('\n'), '⏰ 1 tunnin päästä: <b>Ilta</b>\n🗓 klo 17.40');
  assert.match(reminderText(en, 'Night', c, 'eve18'), /^⏰ Tomorrow: <b>Night<\/b>\n🗓 Fri 4 Dec, 17:40–18:30\n/);
  assert.equal(reminderText(en, 'Night', c, 'morn9').split('\n').slice(0, 2).join('\n'), '⏰ Today: <b>Night</b>\n🗓 17:40–18:30');
  for (const kind of ['eve18', 'morn9', '2h', '1h']) {
    assert.equal(reminderText(fi, 'Ilta', c, kind).split('\n')[0].includes('17.40'), false, `${kind}: the time only once, on the 🗓 line`);
  }
  assert.equal(reminderText(en, 'Night', { ...c, end: null }, '1h').split('\n').slice(0, 2).join('\n'), '⏰ In 1 hour: <b>Night</b>\n🗓 17:40');
});
