// WCAG AA colour-contrast check (axe-core) of the main screens in light and dark, against the
// screenshot instance (:8790, seeded by shots.mjs). Run via `npm run screenshots`.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { signToken } from '../../src/token.js';
const LANG = process.env.SHOTS_LANG === 'en' ? 'en' : 'fi';
const LOCALE = LANG === 'en' ? 'en-GB' : 'fi-FI';

const ROOT = new URL('../..', import.meta.url).pathname;
const vars = Object.fromEntries(readFileSync(ROOT + '.dev.vars', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const E = await signToken(vars.TOKEN_SECRET, { memberId: 'eppuSample01', ver: 1 });
const A = await signToken(vars.TOKEN_SECRET, { memberId: 'samSample01', ver: 1 });
const BASE = process.env.SHOTS_BASE || 'http://localhost:8790';
const plans = (await (await fetch(BASE + '/api/plans', { headers: { authorization: 'Bearer ' + E } })).json()).plans;
// English titles of the sample plans (shots.mjs seeds them in the run's language).
const EN_TITLE = { 'Joulumarkkinoille': 'Christmas markets', 'Kahville tiistaina?': 'Coffee on Tuesday?', 'Keikalle joulukuussa?': 'Gig in December?', 'Keilailua?': 'Bowling?', 'Lautapeli-ilta?': 'Board game night?', 'Leffaan perjantaina?': 'Movie on Friday?', 'Leffaan torstaina?': 'Movie on Thursday?', 'Luistelemaan': 'Ice skating', 'Museoon?': 'Museum?', 'Perjantai-ilta?': 'Friday night?', 'Saunailta la?': 'Sauna night Sat?', 'Sunnuntaibrunssi': 'Sunday brunch', 'Uimaan?': 'Swimming?', 'Uusi vuosi': "New Year's Eve" };
const id = (t) => plans.find((p) => p.title === (LANG === 'en' ? EN_TITLE[t] : t)).id;
const axeSrc = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
const screens = [
  ['overview-mine', E, ''], ['overview-hers', A, ''],
  ['builder-new-invite', E, '&p=new'], ['builder-invite', E, `&p=${id('Keikalle joulukuussa?')}&v=edit`], ['builder-poll', E, `&p=${id('Uusi vuosi')}&v=edit`],
  ['her-invite', A, `&p=${id('Kahville tiistaina?')}`], ['her-invite-ans', A, `&p=${id('Leffaan perjantaina?')}`],
  ['her-untouched', A, `&p=${id('Sunnuntaibrunssi')}`], ['her-partly', A, `&p=${id('Leffaan torstaina?')}`],
  ['my-view-invite', E, `&p=${id('Leffaan perjantaina?')}`], ['my-view+lockin', E, `&p=${id('Perjantai-ilta?')}`],
  ['card-invite-mine', E, `&p=${id('Saunailta la?')}`], ['card-invite-hers', A, `&p=${id('Saunailta la?')}`],
  ['date-card-mine', E, `&p=${id('Joulumarkkinoille')}`], ['cancelled', E, `&p=${id('Keilailua?')}`],
  ['her-suggestions', A, `&p=${id('Lautapeli-ilta?')}`], ['my-suggestions', E, `&p=${id('Lautapeli-ilta?')}`],
  ['nothing-lockable', E, `&p=${id('Uimaan?')}`], ['closed-mine', E, `&p=${id('Museoon?')}`], ['closed-hers', A, `&p=${id('Museoon?')}`],
  ['expired', E, `&p=${id('Luistelemaan')}`],
];
const b = await chromium.launch();
let total = 0;
for (const scheme of ['light', 'dark']) {
  const ctx = await b.newContext({ viewport: { width: 390, height: 844 }, colorScheme: scheme, reducedMotion: 'reduce', locale: LOCALE, bypassCSP: true });
  const p = await ctx.newPage();
  const run = async (name) => {
    await p.addScriptTag({ content: axeSrc });
    const r = await p.evaluate(async () => (await axe.run(document, { runOnly: ['color-contrast'] })).violations);
    const nodes = r.flatMap((v) => v.nodes.map((n) => `${n.target.join(' ')} → ${n.any[0]?.message}`));
    total += nodes.length;
    console.log(`${scheme.padEnd(5)} ${name.padEnd(16)} ${nodes.length ? 'FAIL\n   ' + nodes.slice(0, 6).join('\n   ') : 'ok'}`);
  };
  for (const [name, tok, q] of screens) {
    await p.goto('about:blank'); await p.goto(`${BASE}/#k=${tok}${q}`);
    await p.waitForSelector('main.page:not(.center), main.page'); await p.waitForTimeout(500);
    await p.evaluate(() => document.querySelectorAll('details').forEach((d) => { d.open = true; }));
    await run(name);
    if (name === 'card-invite-mine') {
      await p.locator('.dc-actions button', { hasText: LANG === 'en' ? 'Reschedule' : 'Vaihda aikaa' }).click(); await p.waitForSelector('#lock-date');
      await run('reschedule-form');
    }
  }
  // calendar landing page (static /cal); the .ics navigation is answered with 204 so the page stays
  await p.route('**/ics/**', (route) => route.fulfill({ status: 204 }));
  const ics = new URL((await (await fetch(`${BASE}/api/plans/${id('Saunailta la?')}`, { headers: { authorization: 'Bearer ' + A } })).json()).icsUrl);
  await p.goto('about:blank'); await p.goto(`${BASE}/cal#t=${ics.pathname.slice(5, -4)}&l=${LANG}`);
  await p.waitForSelector('#cal-add:not([hidden])'); await p.waitForTimeout(500);
  await run('calendar-page');
  await p.unroute('**/ics/**');
  await p.goto('about:blank'); await p.goto(`${BASE}/#k=${E}`); await p.waitForSelector('.plan-row');
  await p.locator('.ov-head .icon-btn').click(); await p.waitForSelector('dialog .settings'); await run('settings');
  await ctx.close();
}
await b.close();
console.log('total contrast violations:', total);
if (total) process.exitCode = 1;
