// Calendar landing page (/cal#t=<calendar token>&l=fi|en[&b=<bot>]): opens /ics/<token>.ics in this
// same tab, so the browser itself (Safari, Chrome, …) handles the file and shows the single-event
// "Add to Calendar" preview. A button stays as a fallback if the automatic navigation doesn't happen.
//
// The navigation waits for the page's `load` event: on iOS, starting a navigation cancels the page's
// unfinished loads (stylesheet, font, icon), and since the .ics opens as a preview instead of
// replacing the page, the page would otherwise be left unstyled underneath.
(() => {
  const p = new URLSearchParams(location.hash.slice(1));
  const token = p.get('t') || '';
  const lang = p.get('l') === 'en' ? 'en' : 'fi';
  const bot = p.get('b') || '';
  const valid = /^i1\.[A-Za-z0-9_-]{8,60}\.[A-Za-z0-9_-]{22}$/.test(token);
  const add = document.getElementById('cal-add');
  const hint = document.getElementById('cal-hint');
  const back = document.getElementById('cal-back');
  document.documentElement.lang = lang;
  // "Avaa NEIPAlle?": back to the bot when we came from Telegram, else to the app
  if (/^[A-Za-z0-9_]{5,32}$/.test(bot)) back.href = `https://t.me/${bot}`;

  // relative to this script (a classic script: document.currentScript), so it works from /v/<hash>/js/ too
  fetch(new URL(`../i18n/${lang}.json`, document.currentScript?.src || location.href)).then((r) => r.json()).then((t) => {
    add.textContent = t['d.addToCal'];
    back.textContent = t['cal.back'];
    hint.textContent = valid ? t['cal.hint'] : t['cal.invalid'];
  }).catch(() => { /* keep the Finnish defaults */ });

  if (!valid) { hint.textContent = 'Linkki ei ole voimassa.'; return; }
  const ics = `/ics/${token}.ics`; // same origin, plain https: the browser opens it as one event
  add.href = ics;
  add.hidden = false;
  let done = false;
  const open = () => { if (done) return; done = true; setTimeout(() => { location.href = ics; }, 150); };
  if (document.readyState === 'complete') open(); else addEventListener('load', open, { once: true });
})();
