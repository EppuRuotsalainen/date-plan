// Sample-data screenshots (390x844, light + dark) of every main screen, in Finnish (default) or
// English (SHOTS_LANG=en, from `npm run screenshots -- --lang en`; for the portfolio).
// Run via `npm run screenshots` (scripts/screenshots/run.mjs), which starts an isolated local Worker
// on :8790 with its own database (STATE) and seeds the two sample members first.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken, hmac } from '../../src/token.js';

const BASE = process.env.SHOTS_BASE || 'http://localhost:8790';
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const OUT = (process.env.SHOTS_OUT || ROOT + '/screenshots').replace(/\/?$/, '/');
const LANG = process.env.SHOTS_LANG === 'en' ? 'en' : 'fi';
const L = (fi, en) => (LANG === 'en' ? en : fi); // sample text and UI labels per language
const LOCALE = L('fi-FI', 'en-GB');
const STATE = process.env.STATE;
if (!STATE) { console.error('STATE (the --persist-to directory) is required; use npm run screenshots'); process.exit(1); }
mkdirSync(OUT, { recursive: true });
const vars = Object.fromEntries(readFileSync(ROOT + '/.dev.vars', 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1).trim()]));
const EPPU = await signToken(vars.TOKEN_SECRET, { memberId: 'eppuSample01', ver: 1 });
const SAM = await signToken(vars.TOKEN_SECRET, { memberId: 'samSample01', ver: 1 });
const d1 = (sql) => execFileSync('npx', ['wrangler', 'd1', 'execute', 'dates', '--local', '--persist-to', STATE, '--command', sql], { cwd: ROOT, stdio: 'pipe' });
async function api(tok, method, path, body) {
  const r = await fetch(BASE + path, { method, headers: { authorization: 'Bearer ' + tok, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  const d = await r.json();
  if (!r.ok) throw new Error(`${method} ${path}: ${JSON.stringify(d)}`);
  return d;
}
const T = (id, date, start, extra = {}) => ({ id, date, start, ...extra });
const O = (id, label, extra = {}) => ({ id, label, ...extra });
async function make(p, { publish = true } = {}) {
  const c = await api(EPPU, 'POST', '/api/plans', p);
  if (publish) await api(EPPU, 'POST', `/api/plans/${c.plan.id}/publish`, {});
  return c.plan.id;
}

// ---------- seed ----------
const P = {};
P.keilailu = await make({ lang: LANG, title: L('Keilailua?', 'Bowling?'), body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-21', '17:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [O('k', L('Keilailu', 'Bowling'), { place: 'Tali Bowling' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.keilailu}/send`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['k'] } } });
await api(EPPU, 'POST', `/api/plans/${P.keilailu}/confirm`, { timeId: 'a', activityId: 'k' });
await api(EPPU, 'POST', `/api/plans/${P.keilailu}/cancel`, {});

P.joulu = await make({ lang: LANG, title: L('Joulumarkkinoille', 'Christmas markets'), body: { note: L('Glögiä ja piparia, kumpi päivä sopisi?', 'Mulled wine and gingerbread, which day works?'), answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-06', '14:00', { end: '17:00' }), T('b', '2026-12-12', '15:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [
    O('m1', L('Tuomaan markkinat', 'St. Thomas Market'), { place: 'Esplanadi', link: 'https://www.tuomaanmarkkinat.fi' }),
    O('m2', L('Wanhan Sataman joulumarkkinat', 'Wanha Satama Christmas market'), { place: 'Wanha Satama' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.joulu}/send`, { answers: { t: { slots: { a: 'yes', b: 'maybe' } }, q: { sel: ['m1'] } } });
await api(EPPU, 'POST', `/api/plans/${P.joulu}/confirm`, { timeId: 'a', activityId: 'm1', note: L('Glögit minun piikkiin', 'Mulled wine is on me') });

P.leffa = await make({ lang: LANG, title: L('Leffaan torstaina?', 'Movie on Thursday?'), body: { note: L('Uusi Pixar-leffa tuli juuri ensi-iltaan.', 'The new Pixar film just came out.'), answerBy: '2026-11-25', place: 'Kino Tennispalatsi', link: 'https://www.finnkino.fi', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-26', '18:30'), T('b', '2026-11-26', '21:00')] },
  { id: 'q', kind: 'choice', role: 'activity', label: L('Mikä elokuva?', 'Which film?'), options: [O('f1', L('Pixar-leffa', 'Pixar film'), { place: 'Kino Tennispalatsi' }), O('f2', L('Kauhuleffa', 'Horror film')), O('f3', L('Joku draama', 'Some drama'))] },
  { id: 'h', kind: 'choice', label: L('Herkut?', 'Snacks?'), multi: true, options: [O('h1', L('Popcornit', 'Popcorn')), O('h2', L('Nachot', 'Nachos')), O('h3', L('Karkkipussi', 'Bag of sweets'))] }] } });
await api(SAM, 'PUT', `/api/plans/${P.leffa}/response`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['f1'] } } });

P.perjantai = await make({ lang: LANG, title: L('Perjantai-ilta?', 'Friday night?'), body: { note: L('Ois kiva nähdä taas viikonloppuna. Valitse mikä sopii!', 'Would be nice to see you again this weekend. Pick what works!'), answerBy: '2026-11-26', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-11-27', '18:00', { end: '22:00' }), T('b', '2026-11-28', '12:00'), T('c', '2026-11-28', '19:00'), T('d', '2026-11-29', '14:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('o1', L('Illallinen ulkona', 'Dinner out'), { place: 'Ravintola Juuri', link: 'https://www.juuri.fi' }),
    O('o2', L('Leffailta', 'Movie night'), { place: 'Kino Engel' }),
    O('o3', L('Sauna ja uinti', 'Sauna and a swim'), { place: 'Allas Sea Pool', note: L('Ota uikkarit mukaan', 'Bring your swimsuit') })] },
  { id: 'f', kind: 'choice', label: L('Mitä syötäisiin?', 'What should we eat?'), multi: true, options: [O('f1', L('Pizzaa', 'Pizza')), O('f2', L('Sushia', 'Sushi')), O('f3', L('Thaimaalaista', 'Thai')), O('f4', L('Kotiruokaa', 'Home cooking'))] }] } });
await api(SAM, 'POST', `/api/plans/${P.perjantai}/send`, { answers: {
  t: { slots: { a: 'yes', b: 'no', c: 'maybe', d: 'yes' } }, q: { sel: ['o3'], other: L('Tai lautapelikahvila?', 'Or a board game café?') }, f: { sel: ['f2', 'f3'] } } });

P.sushi = await make({ lang: LANG, title: L('Sushit perjantaina?', 'Sushi on Friday?'), body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-04', '18:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [O('s1', L('Sushibaari', 'Sushi bar')), O('s2', L('Tilataan kotiin', 'Order in'))] }] } });
await api(SAM, 'POST', `/api/plans/${P.sushi}/send`, { answers: { t: { slots: { a: 'maybe' } }, q: { sel: ['s1'] } } });
await api(SAM, 'PUT', `/api/plans/${P.sushi}/response`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['s2'] } } });

P.brunssi = await make({ lang: LANG, title: L('Sunnuntaibrunssi', 'Sunday brunch'), body: { note: L('Herätään rauhassa ja mennään syömään.', 'Slow morning, then out to eat.'), answerBy: '2026-11-28', place: 'Kahvila Regatta', link: 'https://example.com/regatta', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-29', '11:00'), T('b', '2026-12-06', '11:30', { place: L('Meillä', 'Our place'), note: L('Minä teen pannarit', "I'll make pancakes") })] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('b1', 'Kahvila Regatta', { place: 'Merikannontie 8' }), O('b2', L('Brunssi kotona', 'Brunch at home'), { note: L('Minä teen pannarit', "I'll make pancakes") }), O('b3', L('Hotellibrunssi', 'Hotel brunch'), { link: 'https://example.com/brunssi' })] }] } });

P.kavely = await make({ lang: LANG, title: L('Lauantaikävely', 'Saturday walk'), body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-28', '13:00')] },
  { id: 'q', kind: 'choice', role: 'activity', label: L('Missä kävellään?', 'Where shall we walk?'), options: [O('k1', 'Seurasaari'), O('k2', 'Nuuksio'), O('k3', 'Kaivopuisto')] }] } });

P.uusivuosi = await make({ lang: LANG, title: L('Uusi vuosi', "New Year's Eve"), body: { note: L('Missä vaihdetaan vuotta?', 'Where shall we see in the new year?'), answerBy: '2026-12-20', place: 'Helsinki', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-12-31', '19:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('u1', L('Ilotulitus Kaivopuistossa', 'Fireworks in Kaivopuisto'), { place: 'Kaivopuisto' }), O('u2', L('Kotibileet', 'House party')), O('u3', L('Mökille', 'To the cottage'), { note: L('Sauna lämpiää klo 18', 'Sauna is warm from 18:00') })] },
  { id: 'r', kind: 'choice', label: L('Mitä syödään?', 'What shall we eat?'), multi: true, options: [O('r1', 'Fondue'), O('r2', L('Tapaksia', 'Tapas')), O('r3', L('Sushia', 'Sushi'))] }] } }, { publish: false });

const INV = (id, title, note, { place, link, ...slot }, replies, over = {}) => ({ lang: LANG, title, body: { type: 'invite', note, answerBy: '', autoConfirm: true, ...(place ? { place } : {}), ...(link ? { link } : {}), ...over,
  questions: [{ id: 'q1', kind: 'time', allowOther: false, options: [{ id: 's1', ...slot }], replies: replies.map(([label, tag], i) => ({ id: 'r' + (i + 1), label, tag })) }] } });
const BASIC = [[L('Kyllä, tulen mukaan!', "Yes, I'm in!"), 'yes'], [L('Ehkä, kerron myöhemmin', "Maybe, I'll let you know"), 'maybe'], [L('En pääse, mulla on muuta', "Can't make it, I have plans"), 'no']];
P.leffaInv = await make(INV('li', L('Leffaan perjantaina?', 'Movie on Friday?'), L('Dune 3 Tennarissa, liput mä hoidan.', "Dune 3 at Tennispalatsi, I'll get the tickets."), { date: '2026-11-27', start: '18:00', end: '21:00', place: 'Kino Tennispalatsi', link: 'https://www.finnkino.fi' }, BASIC));
await api(SAM, 'POST', `/api/plans/${P.leffaInv}/send`, { answers: { q1: { reply: 'r2' } } });
P.sauna = await make(INV('sa', L('Saunailta la?', 'Sauna night Sat?'), L('Lämmitän saunan seitsemäksi.', "I'll heat the sauna for seven."), { date: '2026-11-28', start: '19:00', place: L('Meillä', 'Our place') }, [[L('Tulen!', "I'm in!"), 'yes'], [L('Tulen myöhemmin', "I'll come later"), 'yes'], [L('En pääse', "Can't make it"), 'no']]));
await api(SAM, 'POST', `/api/plans/${P.sauna}/send`, { answers: { q1: { reply: 'r1' } } });
P.kahvi = await make(INV('ka', L('Kahville tiistaina?', 'Coffee on Tuesday?'), L('Uusi paahtimo avautui Kallioon.', 'A new roastery opened in Kallio.'), { date: '2026-11-24', start: '16:30', place: 'Kallio', link: 'https://example.com/paahtimo' }, [[L('Lähden!', "I'm in!"), 'yes'], [L('Lähden, jos ehdin', 'If I have time'), 'maybe'], [L('En tällä kertaa', 'Not this time'), 'no']]));
P.keikkaDraft = await make(INV('kd', L('Keikalle joulukuussa?', 'Gig in December?'), L('Liput myynnissä perjantaina.', 'Tickets go on sale Friday.'), { date: '2026-12-12', start: '20:00', end: '23:30', place: 'Tavastia', link: 'https://www.tavastiaklubi.fi' }, BASIC, { autoConfirm: false }), { publish: false });
// her own suggestions: all "no" to my times, two times of her own + an own activity
P.peli = await make({ lang: LANG, title: L('Lautapeli-ilta?', 'Board game night?'), body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-12-03', '18:00'), T('b', '2026-12-04', '18:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [O('p1', L('Meillä', 'Our place')), O('p2', L('Lautapelikahvila', 'Board game café'), { place: 'Kallio' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.peli}/send`, { answers: {
  t: { slots: { a: 'no', b: 'no' }, sug: [T('hs1', '2026-12-05', '17:00'), T('hs2', '2026-12-06', '14:00', { end: '18:00' })], other: L('Viikolla on kiirettä, viikonloppu käy.', 'Busy week, the weekend works.') },
  q: { own: [O('ho1', L('Pakohuone', 'Escape room'), { place: 'Kamppi', link: 'https://example.com/pakohuone' })] } } });
// all "no", nothing suggested: nothing to lock in
P.uinti = await make({ lang: LANG, title: L('Uimaan?', 'Swimming?'), body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-01', '17:00'), T('b', '2026-12-02', '17:00')] }] } });
await api(SAM, 'POST', `/api/plans/${P.uinti}/send`, { answers: { t: { slots: { a: 'no', b: 'no' } } } });
// an invite answered Maybe (asks before locking in)
P.konsertti = await make(INV('ko', L('Konserttiin?', 'Concert?'), L('Sain kaksi lippua.', 'I got two tickets.'), { date: '2026-12-10', start: '19:00', place: 'Musiikkitalo' }, BASIC, { autoConfirm: false }));
await api(SAM, 'POST', `/api/plans/${P.konsertti}/send`, { answers: { q1: { reply: 'r2' } } });
// closed ("Ei käynyt") and expired ("Vanhentunut")
P.museo = await make({ lang: LANG, title: L('Museoon?', 'Museum?'), body: { note: '', answerBy: '', questions: [{ id: 't', kind: 'time', options: [T('a', '2026-12-02', '12:00')] }] } });
await api(SAM, 'POST', `/api/plans/${P.museo}/send`, { answers: { t: { slots: { a: 'no' } } } });
await api(EPPU, 'POST', `/api/plans/${P.museo}/close`, {});
P.luistelu = await make({ lang: LANG, title: L('Luistelemaan', 'Ice skating'), body: { note: '', answerBy: '', questions: [{ id: 't', kind: 'time', options: [T('a', '2026-12-01', '18:00')] }] } });
d1(`UPDATE plans SET state = 'expired' WHERE id = '${P.luistelu}'`); // what the daily cron does once every time has passed
// an invite that allows another time (the bot's "Ehdota muuta aikaa" opens the Mini App there)
P.lounas = await make(INV('lo', L('Lounaalle ke?', 'Lunch Wed?'), '', { date: '2026-12-02', start: '11:30', place: 'Ravintola Savoy' }, BASIC));
d1(`UPDATE plans SET body = json_set(body, '$.questions[0].allowOther', json('true')) WHERE id = '${P.lounas}'`);

// public card link for the locked invite; a current Telegram invite for Sam (Settings shows its expiry)
const CARD_URL = (await api(EPPU, 'POST', `/api/plans/${P.sauna}/card-link`, {})).url;
await api(EPPU, 'POST', '/api/invites', { memberId: 'samSample01', replace: true });
// the calendar landing page for her copy of the locked invite, as the bot / Mini App link it
const herIcs = new URL((await api(SAM, 'GET', `/api/plans/${P.sauna}`)).icsUrl);
const CAL_URL = `${BASE}/cal#t=${herIcs.pathname.slice('/ics/'.length, -'.ics'.length)}&l=${LANG}`;
console.log('seeded', P);

// ---------- screenshots ----------
const hex = (b) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
async function initData(user) {
  const p = new URLSearchParams({ auth_date: String(Math.floor(Date.now() / 1000)), query_id: 'AAH', user: JSON.stringify(user) });
  const check = [...p].map(([k, v]) => `${k}=${v}`).sort().join('\n');
  p.set('hash', hex(await hmac(await hmac('WebAppData', '123456:fake-test-token'), check)));
  return p.toString();
}
const TG_THEME = {
  light: { bg_color: '#ffffff', secondary_bg_color: '#efeff4', text_color: '#000000', hint_color: '#8e8e93', link_color: '#007aff', button_color: '#007aff', button_text_color: '#ffffff' },
  dark: { bg_color: '#1c1c1d', secondary_bg_color: '#000000', text_color: '#ffffff', hint_color: '#98989e', link_color: '#3e88f7', button_color: '#3e88f7', button_text_color: '#ffffff' },
};

const browser = await chromium.launch({ args: [`--lang=${LOCALE}`], env: { ...process.env, LANG: L('fi_FI.UTF-8', 'en_GB.UTF-8'), LANGUAGE: LANG, LC_ALL: L('fi_FI.UTF-8', 'en_GB.UTF-8') } });
const errors = [];
const resetKavely = () => d1(`UPDATE responses SET answers='{}', status='in_progress', sent_at=NULL, notify_due_at=NULL, last_notified_at=NULL WHERE plan_id='${P.kavely}'`);


const resetKahvi = () => d1(`UPDATE responses SET answers='{}', status='in_progress', sent_at=NULL, notify_due_at=NULL, last_notified_at=NULL WHERE plan_id='${P.kahvi}'`);

for (const scheme of ['light', 'dark']) {
  resetKavely(); resetKahvi();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: LOCALE, timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce',
    userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  const n = (name) => `${OUT}${name}-${scheme}`;
  const shoot = async (name, { full = true } = {}) => {
    await page.waitForTimeout(350);
    await page.screenshot({ path: n(name) + '.png' });
    if (full) await page.screenshot({ path: n(name) + '-full.png', fullPage: true });
  };
  const open = async (tok, params, sel) => {
    await page.goto('about:blank');
    await page.goto(`${BASE}/#k=${tok}${params}`);
    await page.waitForSelector(sel);
  };

  // overviews + settings
  await open(EPPU, '', '.plan-row');
  await shoot('01-overview-mine');
  await open(SAM, '', '.plan-row');
  await shoot('02-overview-hers');
  await open(EPPU, '', '.plan-row');
  await page.locator('.ov-head .icon-btn').click();
  await page.waitForSelector('dialog .settings');
  await shoot('03-settings', { full: false });

  // builder: new invite (default), a filled invite, a poll
  await open(EPPU, '&p=new', '.builder .reply-item');
  await shoot('04-builder-new-invite');
  await open(EPPU, `&p=${P.keikkaDraft}&v=edit`, '.builder .reply-item');
  await shoot('05-builder-invite-filled');
  await open(EPPU, `&p=${P.uusivuosi}&v=edit`, '.builder .input-title');
  await page.locator('.b-q').nth(1).locator('.b-item').nth(0).locator('summary').click();
  await page.evaluate(() => scrollTo(0, 0));
  await shoot('06-builder-poll');

  // her views: invite untouched / answered, polls
  await open(SAM, `&p=${P.kahvi}`, '.reply-btn');
  await shoot('07-her-invite');
  await page.locator('.reply-btn').nth(1).click();
  await page.waitForSelector(`.send-status:has-text("${L('Lähetetty', 'Sent')}")`);
  await shoot('08-her-invite-answered');
  await open(SAM, `&p=${P.brunssi}`, '.answer .slot');
  await shoot('09-her-poll-untouched');
  await open(SAM, `&p=${P.leffa}`, '.answer .slot');
  await shoot('10-her-poll-partly-answered');
  await open(SAM, `&p=${P.kavely}`, '.answer .slot');
  await page.locator('.slot .tri-yes').first().click();
  await page.locator('section.q').nth(1).locator('.opt').nth(1).click();
  await page.waitForSelector('.saved[data-state="saved"]');
  await page.locator('.send-btn').click();
  await page.waitForSelector('.sent-screen:not([hidden])');
  await shoot('11-her-poll-after-send', { full: false });

  // my views
  await open(EPPU, `&p=${P.leffaInv}`, '.creator .answers');
  await shoot('12-my-view-invite');
  await open(EPPU, `&p=${P.perjantai}`, '.creator .answers');
  await shoot('13-my-view-poll-answers');
  await page.evaluate(() => document.querySelector('.lockin').scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: n('14-lockin-poll') + '.png' });

  // confirmed cards + invite reschedule form
  await open(EPPU, `&p=${P.sauna}`, '.datecard');
  await shoot('15-card-invite-mine');
  await page.locator('.dc-actions button', { hasText: L('Vaihda aikaa', 'Reschedule') }).click();
  await page.waitForSelector('#lock-date');
  await page.evaluate(() => document.querySelector('.lockin').scrollIntoView({ block: 'start' }));
  await page.screenshot({ path: n('16-reschedule-invite') + '.png' });
  await open(SAM, `&p=${P.sauna}`, '.datecard');
  await shoot('17-card-invite-hers');
  await open(EPPU, `&p=${P.joulu}`, '.datecard');
  await shoot('18-card-poll-mine');

  // her own suggestions; nothing to lock in; asking before Maybe; closed
  const toEl = (sel) => page.evaluate((s) => document.querySelector(s).scrollIntoView({ block: 'start' }), sel);
  await open(SAM, `&p=${P.peli}`, '.answer .suggest');
  await toEl('.answer .suggest');
  await page.screenshot({ path: n('23-her-suggestions') + '.png' });
  await open(EPPU, `&p=${P.peli}`, '.creator .answers');
  await toEl('.creator .answers');
  await page.screenshot({ path: n('24-my-answers-suggestions') + '.png' });
  await toEl('.lockin');
  await page.screenshot({ path: n('25-lockin-suggestions') + '.png' });
  await open(EPPU, `&p=${P.uinti}`, '.lockin');
  await shoot('26-nothing-lockable', { full: false });
  await page.locator('.lockin button', { hasText: L('Sulje suunnitelma', 'Close plan') }).click();
  await page.waitForSelector('dialog[open]');
  await shoot('27-close-confirm', { full: false });
  await open(EPPU, `&p=${P.konsertti}`, '.lockin');
  await page.locator('.lockin button', { hasText: L('Lukitse', 'Lock it in') }).click();
  await page.waitForSelector('dialog[open]');
  await shoot('28-maybe-confirm', { full: false });
  await open(EPPU, `&p=${P.museo}`, '.ended-card');
  await shoot('29-closed-mine', { full: false });
  await open(SAM, `&p=${P.museo}`, '.ended-card');
  await shoot('30-closed-hers', { full: false });

  // reminders: builder → Lisäasetukset, and the plan view's "Muistutukset" (⚙ Asetukset is 03)
  await open(EPPU, '&p=new', '.builder .reply-item');
  await page.locator('.builder details.adv summary').click();
  await page.evaluate(() => [...document.querySelectorAll('.builder details.adv .field')].find((f) => f.querySelector('.pick-chip')).scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: n('33-builder-reminders') + '.png' });
  await open(EPPU, `&p=${P.sauna}`, '.card.reminders');
  await toEl('.card.reminders');
  await page.screenshot({ path: n('34-plan-reminders') + '.png' });
  await ctx.close();

  // public read-only card (#c=…), opened in a browser with no member link
  const pctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: LOCALE, timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce',
  });
  const pp = await pctx.newPage();
  pp.on('pageerror', (e) => errors.push(e.message));
  await pp.goto(CARD_URL);
  await pp.waitForSelector('.datecard');
  await pp.waitForTimeout(350);
  await pp.screenshot({ path: `${OUT}21-public-card-${scheme}.png` });

  // calendar landing page (/cal): the .ics request is answered with 204 so the page stays visible
  await pp.route('**/ics/**', (route) => route.fulfill({ status: 204 }));
  await pp.goto('about:blank');
  await pp.goto(CAL_URL);
  await pp.waitForSelector('#cal-add:not([hidden])');
  await pp.waitForTimeout(500);
  await pp.screenshot({ path: `${OUT}22-calendar-page-${scheme}.png` });
  await pctx.close();

  // Mini App (her, inside Telegram, Telegram theme)
  const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: LOCALE, timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce' });
  const tp = await tctx.newPage();
  tp.on('pageerror', (e) => errors.push(e.message));
  const hash = new URLSearchParams({ tgWebAppData: await initData({ id: 7001, first_name: 'Sam', language_code: LANG }), tgWebAppVersion: '8.0', tgWebAppPlatform: 'ios', tgWebAppThemeParams: JSON.stringify(TG_THEME[scheme]) }).toString();
  for (const [name, id, sel, extra = ''] of [['19-miniapp-invite', P.leffaInv, '.reply-btn'], ['20-miniapp-poll', P.leffa, '.answer .slot'], ['31-miniapp-suggest', P.lounas, '.suggest .sug-item', '&s=suggest']]) {
    await tp.goto('about:blank');
    await tp.goto(`${BASE}/?tg=1&p=${id}${extra}#${hash}`);
    await tp.waitForSelector(sel);
    await tp.waitForTimeout(350);
    await tp.screenshot({ path: `${OUT}${name}-${scheme}.png` });
    await tp.screenshot({ path: `${OUT}${name}-${scheme}-full.png`, fullPage: true });
  }
  await tctx.close();
}
await browser.close();
console.log('errors:', errors.length ? errors : 'none');
