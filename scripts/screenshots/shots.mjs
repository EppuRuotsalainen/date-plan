// Sample-data screenshots (390x844, Finnish, light + dark) of every main screen.
// Run via `npm run screenshots` (scripts/screenshots/run.mjs), which starts an isolated local Worker
// on :8790 with its own database (STATE) and seeds the two sample members first.
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { signToken, hmac } from '../../src/token.js';

const BASE = process.env.SHOTS_BASE || 'http://localhost:8790';
const ROOT = new URL('../..', import.meta.url).pathname.replace(/\/$/, '');
const OUT = ROOT + '/screenshots/';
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
P.keilailu = await make({ lang: 'fi', title: 'Keilailua?', body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-21', '17:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [O('k', 'Keilailu', { place: 'Tali Bowling' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.keilailu}/send`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['k'] } } });
await api(EPPU, 'POST', `/api/plans/${P.keilailu}/confirm`, { timeId: 'a', activityId: 'k' });
await api(EPPU, 'POST', `/api/plans/${P.keilailu}/cancel`, {});

P.joulu = await make({ lang: 'fi', title: 'Joulumarkkinoille', body: { note: 'Glögiä ja piparia, kumpi päivä sopisi?', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-06', '14:00', { end: '17:00' }), T('b', '2026-12-12', '15:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [
    O('m1', 'Tuomaan markkinat', { place: 'Esplanadi', link: 'https://www.tuomaanmarkkinat.fi' }),
    O('m2', 'Wanhan Sataman joulumarkkinat', { place: 'Wanha Satama' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.joulu}/send`, { answers: { t: { slots: { a: 'yes', b: 'maybe' } }, q: { sel: ['m1'] } } });
await api(EPPU, 'POST', `/api/plans/${P.joulu}/confirm`, { timeId: 'a', activityId: 'm1', note: 'Glögit minun piikkiin' });

P.leffa = await make({ lang: 'fi', title: 'Leffaan torstaina?', body: { note: 'Uusi Pixar-leffa tuli juuri ensi-iltaan.', answerBy: '2026-11-25', place: 'Kino Tennispalatsi', link: 'https://www.finnkino.fi', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-26', '18:30'), T('b', '2026-11-26', '21:00')] },
  { id: 'q', kind: 'choice', role: 'activity', label: 'Mikä elokuva?', options: [O('f1', 'Pixar-leffa', { place: 'Kino Tennispalatsi' }), O('f2', 'Kauhuleffa'), O('f3', 'Joku draama')] },
  { id: 'h', kind: 'choice', label: 'Herkut?', multi: true, options: [O('h1', 'Popcornit'), O('h2', 'Nachot'), O('h3', 'Karkkipussi')] }] } });
await api(SAM, 'PUT', `/api/plans/${P.leffa}/response`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['f1'] } } });

P.perjantai = await make({ lang: 'fi', title: 'Perjantai-ilta?', body: { note: 'Ois kiva nähdä taas viikonloppuna. Valitse mikä sopii!', answerBy: '2026-11-26', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-11-27', '18:00', { end: '22:00' }), T('b', '2026-11-28', '12:00'), T('c', '2026-11-28', '19:00'), T('d', '2026-11-29', '14:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('o1', 'Illallinen ulkona', { place: 'Ravintola Juuri', link: 'https://www.juuri.fi' }),
    O('o2', 'Leffailta', { place: 'Kino Engel' }),
    O('o3', 'Sauna ja uinti', { place: 'Allas Sea Pool', note: 'Ota uikkarit mukaan' })] },
  { id: 'f', kind: 'choice', label: 'Mitä syötäisiin?', multi: true, options: [O('f1', 'Pizzaa'), O('f2', 'Sushia'), O('f3', 'Thaimaalaista'), O('f4', 'Kotiruokaa')] }] } });
await api(SAM, 'POST', `/api/plans/${P.perjantai}/send`, { answers: {
  t: { slots: { a: 'yes', b: 'no', c: 'maybe', d: 'yes' } }, q: { sel: ['o3'], other: 'Tai lautapelikahvila?' }, f: { sel: ['f2', 'f3'] } } });

P.sushi = await make({ lang: 'fi', title: 'Sushit perjantaina?', body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-04', '18:00')] },
  { id: 'q', kind: 'choice', role: 'activity', options: [O('s1', 'Sushibaari'), O('s2', 'Tilataan kotiin')] }] } });
await api(SAM, 'POST', `/api/plans/${P.sushi}/send`, { answers: { t: { slots: { a: 'maybe' } }, q: { sel: ['s1'] } } });
await api(SAM, 'PUT', `/api/plans/${P.sushi}/response`, { answers: { t: { slots: { a: 'yes' } }, q: { sel: ['s2'] } } });

P.brunssi = await make({ lang: 'fi', title: 'Sunnuntaibrunssi', body: { note: 'Herätään rauhassa ja mennään syömään.', answerBy: '2026-11-28', place: 'Kahvila Regatta', link: 'https://example.com/regatta', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-29', '11:00'), T('b', '2026-12-06', '11:30', { place: 'Meillä', note: 'Minä teen pannarit' })] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('b1', 'Kahvila Regatta', { place: 'Merikannontie 8' }), O('b2', 'Brunssi kotona', { note: 'Minä teen pannarit' }), O('b3', 'Hotellibrunssi', { link: 'https://example.com/brunssi' })] }] } });

P.kavely = await make({ lang: 'fi', title: 'Lauantaikävely', body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-11-28', '13:00')] },
  { id: 'q', kind: 'choice', role: 'activity', label: 'Missä kävellään?', options: [O('k1', 'Seurasaari'), O('k2', 'Nuuksio'), O('k3', 'Kaivopuisto')] }] } });

P.uusivuosi = await make({ lang: 'fi', title: 'Uusi vuosi', body: { note: 'Missä vaihdetaan vuotta?', answerBy: '2026-12-20', place: 'Helsinki', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-12-31', '19:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [
    O('u1', 'Ilotulitus Kaivopuistossa', { place: 'Kaivopuisto' }), O('u2', 'Kotibileet'), O('u3', 'Mökille', { note: 'Sauna lämpiää klo 18' })] },
  { id: 'r', kind: 'choice', label: 'Mitä syödään?', multi: true, options: [O('r1', 'Fondue'), O('r2', 'Tapaksia'), O('r3', 'Sushia')] }] } }, { publish: false });

const INV = (id, title, note, { place, link, ...slot }, replies, over = {}) => ({ lang: 'fi', title, body: { type: 'invite', note, answerBy: '', autoConfirm: true, ...(place ? { place } : {}), ...(link ? { link } : {}), ...over,
  questions: [{ id: 'q1', kind: 'time', allowOther: false, options: [{ id: 's1', ...slot }], replies: replies.map(([label, tag], i) => ({ id: 'r' + (i + 1), label, tag })) }] } });
const BASIC = [['Kyllä, tulen mukaan!', 'yes'], ['Ehkä, kerron myöhemmin', 'maybe'], ['En pääse, mulla on muuta', 'no']];
P.leffaInv = await make(INV('li', 'Leffaan perjantaina?', 'Dune 3 Tennarissa, liput mä hoidan.', { date: '2026-11-27', start: '18:00', end: '21:00', place: 'Kino Tennispalatsi', link: 'https://www.finnkino.fi' }, BASIC));
await api(SAM, 'POST', `/api/plans/${P.leffaInv}/send`, { answers: { q1: { reply: 'r2' } } });
P.sauna = await make(INV('sa', 'Saunailta la?', 'Lämmitän saunan seitsemäksi.', { date: '2026-11-28', start: '19:00', place: 'Meillä' }, [['Tulen!', 'yes'], ['Tulen myöhemmin', 'yes'], ['En pääse', 'no']]));
await api(SAM, 'POST', `/api/plans/${P.sauna}/send`, { answers: { q1: { reply: 'r1' } } });
P.kahvi = await make(INV('ka', 'Kahville tiistaina?', 'Uusi paahtimo avautui Kallioon.', { date: '2026-11-24', start: '16:30', place: 'Kallio', link: 'https://example.com/paahtimo' }, [['Lähden!', 'yes'], ['Lähden, jos ehdin', 'maybe'], ['En tällä kertaa', 'no']]));
P.keikkaDraft = await make(INV('kd', 'Keikalle joulukuussa?', 'Liput myynnissä perjantaina.', { date: '2026-12-12', start: '20:00', end: '23:30', place: 'Tavastia', link: 'https://www.tavastiaklubi.fi' }, BASIC, { autoConfirm: false }), { publish: false });
// her own suggestions: all "no" to my times, two times of her own + an own activity
P.peli = await make({ lang: 'fi', title: 'Lautapeli-ilta?', body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', allowOther: true, options: [T('a', '2026-12-03', '18:00'), T('b', '2026-12-04', '18:00')] },
  { id: 'q', kind: 'choice', role: 'activity', allowOther: true, options: [O('p1', 'Meillä'), O('p2', 'Lautapelikahvila', { place: 'Kallio' })] }] } });
await api(SAM, 'POST', `/api/plans/${P.peli}/send`, { answers: {
  t: { slots: { a: 'no', b: 'no' }, sug: [T('hs1', '2026-12-05', '17:00'), T('hs2', '2026-12-06', '14:00', { end: '18:00' })], other: 'Viikolla on kiirettä, viikonloppu käy.' },
  q: { own: [O('ho1', 'Pakohuone', { place: 'Kamppi', link: 'https://example.com/pakohuone' })] } } });
// all "no", nothing suggested: nothing to lock in
P.uinti = await make({ lang: 'fi', title: 'Uimaan?', body: { note: '', answerBy: '', questions: [
  { id: 't', kind: 'time', options: [T('a', '2026-12-01', '17:00'), T('b', '2026-12-02', '17:00')] }] } });
await api(SAM, 'POST', `/api/plans/${P.uinti}/send`, { answers: { t: { slots: { a: 'no', b: 'no' } } } });
// an invite answered Maybe (asks before locking in)
P.konsertti = await make(INV('ko', 'Konserttiin?', 'Sain kaksi lippua.', { date: '2026-12-10', start: '19:00', place: 'Musiikkitalo' }, BASIC, { autoConfirm: false }));
await api(SAM, 'POST', `/api/plans/${P.konsertti}/send`, { answers: { q1: { reply: 'r2' } } });
// closed ("Ei käynyt") and expired ("Vanhentunut")
P.museo = await make({ lang: 'fi', title: 'Museoon?', body: { note: '', answerBy: '', questions: [{ id: 't', kind: 'time', options: [T('a', '2026-12-02', '12:00')] }] } });
await api(SAM, 'POST', `/api/plans/${P.museo}/send`, { answers: { t: { slots: { a: 'no' } } } });
await api(EPPU, 'POST', `/api/plans/${P.museo}/close`, {});
P.luistelu = await make({ lang: 'fi', title: 'Luistelemaan', body: { note: '', answerBy: '', questions: [{ id: 't', kind: 'time', options: [T('a', '2026-12-01', '18:00')] }] } });
d1(`UPDATE plans SET state = 'expired' WHERE id = '${P.luistelu}'`); // what the daily cron does once every time has passed
// an invite that allows another time (the bot's "Ehdota muuta aikaa" opens the Mini App there)
P.lounas = await make(INV('lo', 'Lounaalle ke?', '', { date: '2026-12-02', start: '11:30', place: 'Ravintola Savoy' }, BASIC));
d1(`UPDATE plans SET body = json_set(body, '$.questions[0].allowOther', json('true')) WHERE id = '${P.lounas}'`);

// public card link for the locked invite; a current Telegram invite for Sam (Settings shows its expiry)
const CARD_URL = (await api(EPPU, 'POST', `/api/plans/${P.sauna}/card-link`, {})).url;
await api(EPPU, 'POST', '/api/invites', { memberId: 'samSample01', replace: true });
// the calendar landing page for her copy of the locked invite, as the bot / Mini App link it
const herIcs = new URL((await api(SAM, 'GET', `/api/plans/${P.sauna}`)).icsUrl);
const CAL_URL = `${BASE}/cal#t=${herIcs.pathname.slice('/ics/'.length, -'.ics'.length)}&l=fi`;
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

const browser = await chromium.launch({ args: ['--lang=fi-FI'], env: { ...process.env, LANG: 'fi_FI.UTF-8', LANGUAGE: 'fi', LC_ALL: 'fi_FI.UTF-8' } });
const errors = [];
const resetKavely = () => d1(`UPDATE responses SET answers='{}', status='in_progress', sent_at=NULL, notify_due_at=NULL, last_notified_at=NULL WHERE plan_id='${P.kavely}'`);


const resetKahvi = () => d1(`UPDATE responses SET answers='{}', status='in_progress', sent_at=NULL, notify_due_at=NULL, last_notified_at=NULL WHERE plan_id='${P.kahvi}'`);

for (const scheme of ['light', 'dark']) {
  resetKavely(); resetKahvi();
  const ctx = await browser.newContext({
    viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    locale: 'fi-FI', timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce',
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
  await page.waitForSelector('.send-status:has-text("Lähetetty")');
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
  await page.locator('.dc-actions button', { hasText: 'Vaihda aikaa' }).click();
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
  await page.locator('.lockin button', { hasText: 'Sulje suunnitelma' }).click();
  await page.waitForSelector('dialog[open]');
  await shoot('27-close-confirm', { full: false });
  await open(EPPU, `&p=${P.konsertti}`, '.lockin');
  await page.locator('.lockin button', { hasText: 'Lukitse' }).click();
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
    locale: 'fi-FI', timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce',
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
  const tctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'fi-FI', timezoneId: 'Europe/Helsinki', colorScheme: scheme, reducedMotion: 'reduce' });
  const tp = await tctx.newPage();
  tp.on('pageerror', (e) => errors.push(e.message));
  const hash = new URLSearchParams({ tgWebAppData: await initData({ id: 7001, first_name: 'Sam', language_code: 'fi' }), tgWebAppVersion: '8.0', tgWebAppPlatform: 'ios', tgWebAppThemeParams: JSON.stringify(TG_THEME[scheme]) }).toString();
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
