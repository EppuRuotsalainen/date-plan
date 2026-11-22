// The answer form (her view). Also used for the builder's preview (preview: true → nothing is saved).
import { h, icon, brandIcon, savedIndicator, makeSaver, toast } from '../ui.js';
import { errorText } from '../api.js';
import { fmtSlot, fmtWeekdayShort, mondayOf, addDays, parseDate, isoWeek, todayIn, fmtMonth, fmtWhen } from '../shared/fmt.js';
import { questionLabel, answerableQuestions, unansweredCount, inviteParts, slotPlace, slotLink } from '../shared/plan.js';

const VALS = [['yes', 'check'], ['maybe', 'maybe'], ['no', 'x']];

/**
 * opts: { t, plan, creatorName, answers, status, tz, preview, onSave(answers), onSend(answers), onClosePreview }
 * t must be the translator for the plan's language.
 */
export function renderAnswer(opts) {
  const { t, plan, preview } = opts;
  const lang = plan.lang;
  const body = plan.body;
  const name = opts.creatorName;
  let answers = structuredClone(opts.answers || {});
  let status = opts.status || 'in_progress';
  const qs = answerableQuestions(body);

  const saved = savedIndicator(t);
  const saver = preview ? null : makeSaver({
    save: async (a) => {
      const r = await opts.onSave(a);
      if (r?.status) { status = r.status; refreshFooter(); }
    },
    onState: (s, e) => {
      saved.set(s);
      if (s === 'error' && e?.status >= 400 && e.status < 500 && e.status !== 429) toast(errorText(t, e));
    },
  });

  const ans = (q) => (answers[q.id] ||= {});
  function change() {
    if (status === 'final') status = 'updated';
    refreshFooter();
    saver?.schedule(structuredClone(answers));
  }

  // ---- header ----
  const header = h('header', { class: 'hero' },
    h('p', { class: 'eyebrow' }, brandIcon(), t('a.from', { name })),
    h('h1', { class: 'hero-title' }, plan.title),
    body.note && h('p', { class: 'hero-note' }, body.note),
    body.answerBy && h('p', { class: 'chip chip-soft' }, icon('calendar'),
      t('a.answerBy', { date: fmtSlot(t, lang, { date: body.answerBy }) })));

  // ---- time question: week strip + yes/maybe/no per slot ----
  function timeSection(q, idx) {
    const slots = [...q.options].sort((x, y) => (x.date + x.start).localeCompare(y.date + y.start));
    const byDay = new Map();
    for (const s of slots) { if (!byDay.has(s.date)) byDay.set(s.date, []); byDay.get(s.date).push(s); }
    const dayCells = new Map();
    const today = todayIn(opts.tz || 'Europe/Helsinki');

    const weeks = [...new Set(slots.map((s) => mondayOf(s.date)))].sort();
    const strip = h('div', { class: 'weekstrip', role: 'group', 'aria-label': t('a.days') },
      weeks.map((mon) => h('div', { class: 'week' },
        h('div', { class: 'week-label' }, t('a.week', { n: isoWeek(mon) }), ' · ', fmtMonth(lang, addDays(mon, 3))),
        h('div', { class: 'week-days' },
          Array.from({ length: 7 }, (_, i) => {
            const d = addDays(mon, i);
            const has = byDay.has(d);
            const inner = [h('span', { class: 'wd' }, fmtWeekdayShort(lang, d)), h('span', { class: 'dn' }, String(parseDate(d).getUTCDate())), h('span', { class: 'dot' })];
            const cell = has
              ? h('button', { type: 'button', class: 'day has', 'aria-label': fmtSlot(t, lang, { date: d }), onclick: () => jumpTo(byDay.get(d)[0]) }, inner)
              : h('span', { class: 'day' + (d < today ? ' past' : ''), 'aria-hidden': 'true' }, inner);
            if (has) dayCells.set(d, cell);
            return cell;
          })))));

    function dayState(d) {
      const vals = byDay.get(d).map((s) => ans(q).slots?.[s.id]);
      if (vals.includes('yes')) return 'yes';
      if (vals.includes('maybe')) return 'maybe';
      if (vals.every((v) => v === 'no')) return 'no';
      return '';
    }
    const paintDay = (d) => { dayCells.get(d).dataset.state = dayState(d); };

    const items = new Map();
    function jumpTo(slot) {
      const li = items.get(slot.id);
      li.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
      li.classList.remove('flash'); void li.offsetWidth; li.classList.add('flash');
      li.querySelector('button')?.focus({ preventScroll: true });
    }

    const list = h('ol', { class: 'slots' }, slots.map((s) => {
      const label = fmtSlot(t, lang, s);
      const btns = VALS.map(([v, ic]) => h('button', {
        type: 'button', class: `tri-btn tri-${v}`, 'aria-pressed': 'false', 'data-v': v,
        onclick: () => {
          const a = ans(q); a.slots ||= {};
          if (a.slots[s.id] === v) delete a.slots[s.id]; else a.slots[s.id] = v;
          paint(); paintDay(s.date); change();
        },
      }, icon(ic), h('span', {}, t('a.' + v))));
      const paint = () => {
        const cur = ans(q).slots?.[s.id];
        for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.v === cur));
        li.dataset.state = cur || '';
      };
      const li = h('li', { class: 'slot' },
        h('div', { class: 'slot-when' }, label),
        // only what differs from the shared place/link shown at the top of the card
        meta({ note: s.note, place: s.place !== body.place ? s.place : '', link: s.link !== body.link ? s.link : '' }),
        h('div', { class: 'tri', role: 'group', 'aria-label': label }, btns));
      items.set(s.id, li);
      paint();
      return li;
    }));
    for (const d of byDay.keys()) paintDay(d);

    const shared = (body.place || body.link) && h('div', { class: 'shared-meta' }, meta({ place: body.place, link: body.link }));
    return section(q, idx, t('a.timeHint'), [
      shared, strip, list,
      q.allowOther && otherInput(q, t('a.otherTime'), t('a.otherTimePh')),
    ]);
  }

  // ---- choice question: big tappable options ----
  function choiceSection(q, idx) {
    const btns = q.options.map((o) => {
      const b = h('button', {
        type: 'button', class: 'opt', 'aria-pressed': 'false',
        onclick: () => {
          const a = ans(q);
          let sel = a.sel || [];
          if (sel.includes(o.id)) sel = sel.filter((x) => x !== o.id);
          else sel = q.multi ? [...sel, o.id] : [o.id];
          if (sel.length) a.sel = sel; else delete a.sel;
          paint(); change();
        },
      },
      h('span', { class: 'tick ' + (q.multi ? 'tick-check' : 'tick-radio'), 'aria-hidden': 'true' }, icon('check')),
      h('span', { class: 'opt-text' }, h('span', { class: 'opt-label' }, o.label), meta(o, false)));
      b.dataset.id = o.id;
      return b;
    });
    const paint = () => { const sel = ans(q).sel || []; for (const b of btns) b.setAttribute('aria-pressed', String(sel.includes(b.dataset.id))); };
    paint();
    const rows = q.options.map((o, i) => h('div', { class: 'opt-row' }, btns[i],
      o.link && h('a', { class: 'icon-btn opt-link', href: o.link, target: '_blank', rel: 'noopener noreferrer', 'aria-label': t('common.openLink') + ': ' + o.label }, icon('link'))));
    return section(q, idx, q.multi ? t('a.pickSeveral') : t('a.pickOne'), [
      h('div', { class: 'opts', role: 'group', 'aria-label': questionLabel(t, q) }, rows),
      q.allowOther && otherInput(q, t('a.other'), t('a.otherPh')),
    ]);
  }

  function meta(o, withLink = true) {
    const parts = [
      o.place && h('span', { class: 'meta-item' }, icon('pin'), o.place),
      o.note && h('span', { class: 'meta-item' }, o.note),
      withLink && o.link && h('a', { class: 'meta-item meta-link', href: o.link, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), shortUrl(o.link)),
    ].filter(Boolean);
    return parts.length ? h('span', { class: 'meta' }, parts) : null;
  }

  function otherInput(q, label, ph) {
    const id = 'other-' + q.id;
    return h('div', { class: 'other' },
      h('label', { for: id }, label),
      h('textarea', {
        id, class: 'input', rows: 1, maxlength: 300, placeholder: ph, value: ans(q).other || '',
        oninput: (e) => {
          autoGrow(e.target);
          const a = ans(q);
          if (e.target.value.trim()) a.other = e.target.value; else delete a.other;
          change();
        },
      }));
  }

  function section(q, idx, hint, content) {
    return h('section', { class: 'card q', 'aria-labelledby': 'ql-' + q.id },
      h('div', { class: 'q-head' },
        qs.length > 1 && h('span', { class: 'q-num', 'aria-hidden': 'true' }, String(idx + 1)),
        h('div', {},
          h('h2', { id: 'ql-' + q.id, class: 'q-title' }, questionLabel(t, q)),
          h('p', { class: 'hint' }, hint))),
      content);
  }

  // mutual "Avattu": when the proposer opened the plan after my answer
  const seenLine = () => (opts.seenByCreatorAt && (status === 'final' || status === 'updated')
    ? h('p', { class: 'seen-line muted' }, t('a.seenByCreator', { name, when: fmtWhen(t, lang, opts.seenByCreatorAt, opts.tz || 'Europe/Helsinki') }))
    : null);

  // ---- footer: send ----
  const sendBtn = h('button', { type: 'button', class: 'btn primary big send-btn', onclick: onSend });
  const statusLine = h('p', { class: 'send-status' });
  const seenSlot = h('div', { class: 'seen-slot' });
  function refreshFooter() {
    const n = unansweredCount(body, answers);
    const sent = status === 'final' || status === 'updated';
    sendBtn.replaceChildren(icon('send'), h('span', {}, sent ? t('a.sendChanges') : n ? t('a.sendLeft', { n }) : t('a.send')));
    sendBtn.hidden = status === 'final';
    sendBtn.classList.toggle('ready', !sent && n === 0);
    statusLine.replaceChildren(...(status === 'final'
      ? [icon('check'), t('a.statusSent')]
      : status === 'updated' ? [t('a.statusUpdated', { name })] : []));
    seenSlot.replaceChildren(...[seenLine()].filter(Boolean));
  }

  async function onSend() {
    if (preview) { toast(t('a.previewOnly')); return; }
    sendBtn.disabled = true;
    try {
      await saver.settle();
      const r = await opts.onSend(structuredClone(answers));
      status = r.status;
      saved.set('idle');
      showSent();
    } catch (e) {
      toast(errorText(t, e));
      saver.schedule(structuredClone(answers));
    } finally {
      sendBtn.disabled = false;
      refreshFooter();
    }
  }

  // ---- invite: the time card + the creator's own answer buttons; one tap sends ----
  const inv = inviteParts(body);
  function inviteSection() {
    const { q, slot, replies } = inv;
    const status2 = h('p', { class: 'send-status', 'aria-live': 'polite' });
    const paintStatus = () => {
      const sent = status === 'final' || status === 'updated';
      status2.replaceChildren(...(sent ? [icon('check'), t('a.inviteSent')] : []));
      seenSlot.replaceChildren(...[seenLine()].filter(Boolean));
    };
    let busy = false;
    const btns = replies.map((r) => h('button', {
      type: 'button', class: `reply-btn tag-${r.tag}`, 'aria-pressed': 'false', 'data-id': r.id,
      onclick: async () => {
        if (preview) { toast(t('a.previewOnly')); return; }
        if (busy) return;
        busy = true;
        const before = ans(q).reply;
        ans(q).reply = r.id;
        paint();
        status2.replaceChildren(t('a.inviteSending'));
        try {
          await saver.settle();
          const res = await opts.onSend(structuredClone(answers));
          status = res.status;
          if (res.confirmed) { opts.onConfirmed?.(); return; } // auto-confirmed → show the "Sovittu!" card
        } catch (e) {
          if (before) ans(q).reply = before; else delete ans(q).reply;
          paint();
          toast(errorText(t, e));
        } finally { busy = false; paintStatus(); }
      },
    }, h('span', { class: 'reply-dot', 'aria-hidden': 'true' }), h('span', { class: 'reply-label' }, r.label)));
    const paint = () => { for (const b of btns) b.setAttribute('aria-pressed', String(b.dataset.id === ans(q).reply)); };
    paint(); paintStatus();
    // "Jos valitset ”Tulen!” tai ”Tulen myöhemmin”, aika sovitaan saman tien."
    const yes = replies.filter((r) => r.tag === 'yes').map((r) => t('a.quote', { text: r.label }));
    const yesList = yes.length > 1 ? `${yes.slice(0, -1).join(', ')} ${t('a.or')} ${yes[yes.length - 1]}` : yes[0];
    return [
      h('section', { class: 'card invite-when' },
        h('p', { class: 'slot-when' }, icon('calendar'), fmtSlot(t, lang, slot, { long: true })),
        meta({ note: slot.note, place: slotPlace(body, slot), link: slotLink(body, slot) })),
      h('section', { class: 'card q', 'aria-label': t('a.inviteHint') },
        h('p', { class: 'hint' }, t('a.inviteHint')),
        h('div', { class: 'replies', role: 'group' }, btns),
        body.autoConfirm && yesList && h('p', { class: 'hint' }, t('a.autoHint', { labels: yesList })),
        q.allowOther && otherInput(q, t('a.otherTime'), t('a.otherTimePh')),
        h('div', { class: 'invite-status' }, status2, saved.el), seenSlot),
    ];
  }

  const form = h('div', { class: 'answer-form' },
    header,
    inv?.slot
      ? inviteSection()
      : [qs.map((q, i) => (q.kind === 'time' ? timeSection(q, i) : choiceSection(q, i))),
        h('div', { class: 'sendbar' }, h('div', { class: 'sendbar-inner' }, statusLine, seenSlot, saved.el, sendBtn))]);

  const sentTitle = h('h2', { tabindex: '-1' }, t('a.sentTitle'));
  const sentView = h('section', { class: 'sent-screen', hidden: true },
    h('img', { class: 'sent-art', src: '/img/cheers.svg', alt: '', width: 240, height: 194 }),
    sentTitle,
    h('p', {}, t('a.sentBody', { name })),
    h('button', { type: 'button', class: 'btn', onclick: () => { sentView.hidden = true; form.hidden = false; scrollTo(0, 0); } }, icon('edit'), t('a.edit')));
  function showSent() { form.hidden = true; sentView.hidden = false; scrollTo(0, 0); sentTitle.focus({ focusVisible: false }); }

  const el = h('main', { class: 'page answer' + (preview ? ' is-preview' : ''), lang },
    preview && h('div', { class: 'preview-banner' },
      h('span', {}, icon('eye'), t('b.previewBanner', { name: opts.partnerName || '' })),
      h('button', { type: 'button', class: 'btn small', onclick: opts.onClosePreview }, t('b.closePreview'))),
    form, sentView);

  refreshFooter();
  queueMicrotask(() => el.querySelectorAll('textarea').forEach(autoGrow));
  return { el, dispose() { saver?.flush(); saver?.dispose(); } };
}

export function autoGrow(ta) { ta.style.height = 'auto'; ta.style.height = Math.min(ta.scrollHeight + 2, 240) + 'px'; }
export function shortUrl(u) { try { const x = new URL(u); return x.hostname.replace(/^www\./, ''); } catch { return u; } }
