// Boot + hash router.
//   #k=<token>               overview
//   #k=<token>&p=<planId>    plan (answer form / live answers / date card)
//   #k=…&p=new[&from=<id>[&retime=1]]   builder (new / duplicate / "Ehdota toista aikaa": time cleared)
//   #k=…&p=<id>&v=edit       builder (edit)
//   #c=<card token>          public read-only "Sovittu!" card (no member identity)
// Inside Telegram (v1.5): /?tg=1&p=<planId>, identity from initData instead of a token.
import { api, setAuth, errorText } from './api.js';
import { app, tFor, detectLang, hashParams, lsGet, lsSet, runCleanup, go, setUrlSilently, reloadForNewRelease } from './state.js';
import { h, brandIcon } from './ui.js';
import { renderOverview, settings } from './views/overview.js';
import { renderBuilder } from './views/builder.js';
import { renderPlan } from './views/plan.js';
import { initKeyboard } from './keyboard.js';
import { renderPublicCard } from './views/card.js';

const root = document.getElementById('app');

async function loadMe() {
  const r = await api('GET', '/api/me');
  app.me = r.me;
  app.partner = r.partner;
  app.tz = r.tz;
  app.scope = r.scope;
  app.telegramBot = r.telegramBot;
  app.botUsername = r.botUsername || null;
  app.defaultLang = r.defaultLang;
  app.lang = r.me.lang || detectLang();
  document.documentElement.lang = app.lang;
  if (r.scope === '*' && app.token) lsSet('main', app.token);
}

async function screen(titleKey, bodyKey, opts = {}) {
  const t = await tFor(app.lang || detectLang());
  root.replaceChildren(h('main', { class: 'page center' },
    brandIcon('screen-icon', 88),
    h('h1', {}, t(titleKey)),
    bodyKey && h('p', { class: 'muted' }, opts.raw ? bodyKey : t(bodyKey)),
    opts.retry && h('button', { type: 'button', class: 'btn primary', onclick: () => route() }, t('common.retry'))));
}

let routing = 0;
async function route() {
  const my = ++routing;
  runCleanup();
  const hp = hashParams();
  // Public card link (#c=…): read-only, no member identity; never touches stored member links.
  if (hp.get('c')) return renderPublicCard(root, hp.get('c'));
  const k = hp.get('k');
  const p = hp.get('p') || app.startPlan;
  const v = hp.get('v');
  app.view = { p: p || null, v: v || null }; // the view being shown (sheets restore exactly this on close)

  if (k && k !== app.token) { app.token = k; app.me = null; }
  if (!app.token && !app.initData) {
    const main = lsGet('main');
    if (main) app.token = main;
  }
  app.onRoute?.(p);
  if (!app.token && !app.initData) return screen('welcome.title', 'welcome.body');
  setAuth({ token: app.token, initData: app.initData });

  try {
    if (!app.me) await loadMe();
    if (my !== routing) return;
    document.title = (await tFor(app.lang))('app.title');
    if (p === 'new') {
      const from = hp.get('from');
      const template = from ? (await api('GET', `/api/plans/${from}`)).plan : null;
      if (my !== routing) return;
      return renderBuilder(root, null, template, { retime: hp.get('retime') === '1' });
    }
    if (p) {
      const data = await api('GET', `/api/plans/${encodeURIComponent(p)}`);
      if (my !== routing) return;
      // Opened via the Mini App's start plan: keep it in the URL, so a later re-render (closing ⚙,
      // a language change) stays on this plan instead of falling back to the overview.
      if (!hp.get('p') && app.startPlan) setUrlSilently({ p });
      app.startPlan = null;
      if (data.role === 'creator' && v === 'edit' && ['draft', 'open'].includes(data.plan.state)) {
        return renderBuilder(root, data.plan);
      }
      return renderPlan(root, data);
    }
    return renderOverview(root);
  } catch (e) {
    if (my !== routing) return;
    if (e.status === 401) {
      if (app.initData && !app.token) return screen('app.title', 'tg.private'); // Telegram user who isn't a member
      if (lsGet('main') === app.token) lsSet('main', null);
      return screen('err.title', 'err.unauthorized');
    }
    if (e.status === 404) {
      const t = await tFor(app.lang);
      return screen('err.title', errorText(t, e), { raw: true, retry: false });
    }
    const t = await tFor(app.lang || detectLang());
    return screen('err.title', errorText(t, e), { raw: true, retry: true });
  }
}
app.route = route;

async function boot() {
  const qs = new URLSearchParams(location.search);
  if (qs.get('tg') === '1') {
    let mod;
    try { mod = await import('./telegram.js'); } catch (e) {
      if (reloadForNewRelease()) return; // this page's release is gone: load the current one
      throw e;
    }
    await mod.initTelegram(qs);
  }
  initKeyboard();
  addEventListener('hashchange', route);
  // Mini App started with s=settings (a reminder's "Muistutusasetukset", the bot's /asetukset):
  // the page first (the plan, or the overview), then ⚙ Asetukset over it, at the reminders.
  const sheet = app.startSection === 'settings';
  if (sheet) app.startSection = null;
  await route();
  if (sheet && app.me) settings(await tFor(app.lang), { section: 'reminders' });
}
boot();

export { go };
