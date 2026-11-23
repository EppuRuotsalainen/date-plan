// The answer form (her view). Also used for the builder's preview (preview: true → nothing is saved).
import { h, fill, icon, iconBtn, brandIcon, savedIndicator, makeSaver, toast, dialog } from '../ui.js';
import { errorText } from '../api.js';
import { fmtSlot, fmtWeekdayShort, mondayOf, addDays, parseDate, isoWeek, todayIn, fmtMonth, fmtWhen } from '../shared/fmt.js';
import { questionLabel, answerableQuestions, unansweredSummary, inviteParts, slotPlace, slotLink, newId, LIMITS, suggestedTimes, ownOptions, isPastSlot, endBeforeStart } from '../shared/plan.js';
import { richBlocks, richInline } from '../rich.js';
import { autoGrow, makeEditors } from '../editors.js';

export { autoGrow }; // used by the plan view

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
  // Every answerable thing on the page (each time slot, each question card), for the progress line
  // ("Vastaamatta: 2 aikaa ja 1 kysymys"), the highlight and "scroll to the first unanswered".
  const itemEls = new Map(); // 't:<qId>:<slotId>' → slot row, 'q:<qId>' → question card
  const keyOf = (it) => (it.kind === 'time' ? `t:${it.qId}:${it.slotId}` : `q:${it.qId}`);
  const hasAnyAnswer = () => Object.values(answers).some((a) => a && (Object.keys(a.slots || {}).length || a.sel?.length || a.reply || a.other?.trim()));

  function change() {
    if (status === 'final') status = 'updated';
    refreshFooter();
    saver?.schedule(cleanAnswers());
  }

  // ---- her own suggestions (same editors as the builder) ----
  const tz = opts.tz || 'Europe/Helsinki';
  const ed = makeEditors({ t, tp: () => t, changed: change });
  // suggested times saved before: kept even once their time has passed (the server allows that too)
  const keyOf2 = (o) => `${o.id}|${o.date}|${o.start}`;
  const savedSug = new Set(Object.values(opts.answers || {}).flatMap((a) => suggestedTimes(a).map(keyOf2)));
  const newPast = (o) => isPastSlot(o, tz) && !savedSug.has(keyOf2(o));
  /** What is saved: without unfinished suggestions (no date / time / label) or new ones in the past. */
  function cleanAnswers() {
    const out = structuredClone(answers);
    for (const a of Object.values(out)) {
      if (a.sug) { a.sug = a.sug.filter((o) => o.date && o.start && !newPast(o) && !endBeforeStart(o)); if (!a.sug.length) delete a.sug; }
      if (a.own) { a.own = a.own.filter((o) => o.label?.trim()); if (!a.own.length) delete a.own; }
    }
    return out;
  }

  // ---- header ----
  const header = h('header', { class: 'hero' },
    h('p', { class: 'eyebrow' }, brandIcon(), t('a.from', { name })),
    h('h1', { class: 'hero-title' }, plan.title),
    body.note && h('div', { class: 'hero-note rich' }, richBlocks(body.note)),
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
      itemEls.set(`t:${q.id}:${s.id}`, li);
      paint();
      return li;
    }));
    for (const d of byDay.keys()) paintDay(d);

    const shared = (body.place || body.link) && h('div', { class: 'shared-meta' }, meta({ place: body.place, link: body.link }));
    return section(q, idx, t('a.timeHint'), [
      shared, strip, list,
      q.allowOther && suggestTimes(q),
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
      q.allowOther && ownChoices(q),
    ]);
  }

  /** "Joku muu aika?": up to 3 times of her own (date / start / end, as in the builder) + one note. */
  function suggestTimes(q) {
    const box = h('div', { class: 'suggest', id: 'suggest-' + q.id });
    const min = todayIn(tz);
    const note = otherInput(q, t('a.suggestNote'), t('a.suggestNotePh'), t('common.optional'));
    function paint(focusLast = false) {
      const list = suggestedTimes(ans(q));
      const items = list.map((o, i) => {
        const warn = h('p', { class: 'notice warn sug-past', hidden: !newPast(o) }, t('a.pastSuggestion'));
        return ed.timeEditor(o, {
          min, cls: 'sug-item', after: warn, emptyLabel: t('a.newTime'), onChange: () => { warn.hidden = !newPast(o); refreshFooter(); },
          tools: iconBtn('trash', t('common.remove'), () => { list.splice(i, 1); if (!list.length) delete ans(q).sug; change(); paint(); }),
        });
      });
      fill(box,
        h('p', { class: 'label' }, t('a.otherTime')),
        h('p', { class: 'hint' }, t('a.suggestHint')),
        items.length ? h('ol', { class: 'b-list sug-list' }, items) : null,
        list.length < LIMITS.suggestions && h('button', { type: 'button', class: 'btn small add-sug', onclick: () => {
          // the day after her latest suggestion (or tomorrow), same start time
          const a = ans(q); const last = suggestedTimes(a).filter((o) => o.date).at(-1);
          (a.sug ||= []).push({ id: newId(), date: addDays(last?.date || min, 1), start: last?.start || '18:00' });
          change(); paint(true);
        } }, icon('plus'), t('a.addSuggestion')),
        note);
      if (focusLast) box.querySelector('.sug-item:last-child input[type="date"]')?.focus();
    }
    paint();
    box.paint = paint;
    return box;
  }

  /** "Oma ehdotus": up to 3 options of her own (label + place / link / note, as in the builder). */
  function ownChoices(q) {
    const box = h('div', { class: 'suggest own' });
    function paint(focusLast = false) {
      const a = ans(q);
      const list = ownOptions(a);
      const items = list.map((o, i) => ed.optionEditor(o, {
        ph: t('a.ownPh'), cls: 'own-item',
        tools: iconBtn('trash', t('common.remove'), () => { list.splice(i, 1); if (!list.length) delete a.own; change(); paint(); }),
      }));
      fill(box,
        h('p', { class: 'label' }, t('a.other')),
        h('p', { class: 'hint' }, t('a.ownHint')),
        // free text from before suggestions had a shape: shown, can be removed, not editable
        a.other ? h('div', { class: 'legacy-other' },
          h('p', { class: 'muted' }, t('a.legacyOther')),
          h('p', {}, a.other),
          h('button', { type: 'button', class: 'btn small ghost', onclick: () => { delete a.other; change(); paint(); } }, t('common.remove'))) : null,
        items.length ? h('ol', { class: 'b-list own-list' }, items) : null,
        list.length < LIMITS.suggestions && h('button', { type: 'button', class: 'btn small', onclick: () => {
          (a.own ||= []).push({ id: newId(), label: '' }); paint(true); // saved once it has a label
        } }, icon('plus'), t('a.addOwn')));
      if (focusLast) box.querySelector('.own-item:last-child input')?.focus();
    }
    paint();
    return box;
  }

  function meta(o, withLink = true) {
    const parts = [
      o.place && h('span', { class: 'meta-item' }, icon('pin'), o.place),
      o.note && h('span', { class: 'meta-item rich' }, richInline(o.note)),
      withLink && o.link && h('a', { class: 'meta-item meta-link', href: o.link, target: '_blank', rel: 'noopener noreferrer' }, icon('link'), shortUrl(o.link)),
    ].filter(Boolean);
    return parts.length ? h('span', { class: 'meta' }, parts) : null;
  }

  function otherInput(q, label, ph, hint) {
    const id = 'other-' + q.id;
    return h('div', { class: 'other' },
      h('label', { for: id }, label, hint && h('span', { class: 'opt-hint' }, ' · ', hint)),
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
    const el = h('section', { class: 'card q', 'aria-labelledby': 'ql-' + q.id },
      h('div', { class: 'q-head' },
        qs.length > 1 && h('span', { class: 'q-num', 'aria-hidden': 'true' }, String(idx + 1)),
        h('div', {},
          h('h2', { id: 'ql-' + q.id, class: 'q-title' }, questionLabel(t, q)),
          h('p', { class: 'hint' }, hint))),
      content);
    itemEls.set(`q:${q.id}`, el);
    return el;
  }

  // mutual "Avattu": when the proposer opened the plan after my answer
  const seenLine = () => (opts.seenByCreatorAt && (status === 'final' || status === 'updated')
    ? h('p', { class: 'seen-line muted' }, t('a.seenByCreator', { name, when: fmtWhen(t, lang, opts.seenByCreatorAt, opts.tz || 'Europe/Helsinki') }))
    : null);

  // ---- footer: progress + send ----
  /** "2 aikaa ja 1 kysymys" (plural forms from the dictionary; no case endings needed). */
  const leftList = ({ times, questions }) => [times && t('a.leftTimes', { n: times }), questions && t('a.leftQuestions', { n: questions })]
    .filter(Boolean).join(` ${t('a.and')} `);
  function goFirstUnanswered() {
    const first = unansweredSummary(body, answers).items[0];
    const el = first && itemEls.get(keyOf(first));
    if (!el) return;
    el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'center' });
    el.classList.remove('flash'); void el.offsetWidth; el.classList.add('flash');
    el.querySelector('button, textarea')?.focus({ preventScroll: true });
  }
  const sendBtn = h('button', { type: 'button', class: 'btn primary big send-btn', onclick: onSend });
  const progress = h('button', { type: 'button', class: 'progress-line', onclick: goFirstUnanswered });
  const statusLine = h('p', { class: 'send-status' });
  const seenSlot = h('div', { class: 'seen-slot' });
  function refreshFooter() {
    const left = unansweredSummary(body, answers);
    const n = left.items.length;
    const sent = status === 'final' || status === 'updated';
    // progress line: what's still open (tap → the first one), or "Kaikki vastattu ✓"
    progress.textContent = n ? t('a.left', { list: leftList(left) }) : t('a.allAnswered');
    progress.classList.toggle('done', !n);
    progress.disabled = !n;
    // subtle highlight on what's still open, once she has started answering
    const missing = new Set(hasAnyAnswer() ? left.items.map(keyOf) : []);
    for (const [k, el] of itemEls) el.classList.toggle('is-missing', missing.has(k));
    sendBtn.replaceChildren(icon('send'), h('span', {}, sent ? t('a.sendChanges') : t('a.send')));
    sendBtn.hidden = status === 'final';
    // a suggested time that ends before it starts: fix it first ("Päättyy ennen alkua" under it)
    sendBtn.disabled = Object.values(answers).some((a) => suggestedTimes(a).some(endBeforeStart));
    sendBtn.classList.toggle('ready', !sent && n === 0);
    // one text row above the button: after Send "✓ Lähetetty"; after edits, once everything is
    // answered, "Muutokset tallennettu…"; otherwise the progress line
    const showStatus = status === 'final' || (status === 'updated' && !n);
    statusLine.replaceChildren(...(status === 'final'
      ? [icon('check'), t('a.statusSent')]
      : showStatus ? [t('a.statusUpdated', { name })] : []));
    statusLine.hidden = !showStatus;
    progress.hidden = showStatus;
    // "Eppu näki vastauksesi …" only once sent (the button is gone then, so the bar stays short)
    seenSlot.replaceChildren(...[status === 'final' && seenLine()].filter(Boolean));
  }

  async function onSend() {
    if (preview) { toast(t('a.previewOnly')); return; }
    const left = unansweredSummary(body, answers);
    if (left.items.length) { // "2 aikaa jäi vastaamatta. Lähetetäänkö silti?"
      const go = await dialog({ title: t('a.confirmLeft', { list: leftList(left) }), buttons: [
        { label: t('a.keepAnswering'), value: 'keep', cls: 'ghost' },
        { label: t('send.anyway'), value: 'send', cls: 'primary' },
      ] });
      if (go !== 'send') { if (go === 'keep') goFirstUnanswered(); return; }
    }
    sendBtn.disabled = true;
    try {
      await saver.settle();
      const r = await opts.onSend(cleanAnswers());
      status = r.status;
      saved.set('idle');
      showSent();
    } catch (e) {
      toast(errorText(t, e));
      saver.schedule(cleanAnswers());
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
          const res = await opts.onSend(cleanAnswers());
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
        q.allowOther && suggestTimes(q),
        h('div', { class: 'invite-status' }, status2, saved.el), seenSlot),
    ];
  }

  const form = h('div', { class: 'answer-form' },
    !preview && opts.nav && h('div', { class: 'answer-nav' }, opts.nav), // back to the overview (or "Avaa kaikki suunnitelmat")
    header,
    inv?.slot
      ? inviteSection()
      : [qs.map((q, i) => (q.kind === 'time' ? timeSection(q, i) : choiceSection(q, i))),
        h('div', { class: 'sendbar' }, h('div', { class: 'sendbar-inner' },
          h('div', { class: 'sendbar-meta' }, statusLine, progress, saved.el), // one short text row
          seenSlot, sendBtn))]);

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
  // Opened from "Ehdota muuta aikaa" in Telegram: to "Joku muu aika?" with one time open
  // (empty, so nothing is saved until she picks a date and time).
  if (opts.focus === 'suggest') setTimeout(() => {
    const q = inv?.slot ? inv.q : qs.find((x) => x.kind === 'time');
    const box = q?.allowOther && el.querySelector('#suggest-' + q.id);
    if (!box) return;
    if (!suggestedTimes(ans(q)).length) { (ans(q).sug ||= []).push({ id: newId(), date: '', start: '' }); box.paint(); }
    box.scrollIntoView({ block: 'center' });
    box.classList.remove('flash'); void box.offsetWidth; box.classList.add('flash');
  }, 0);
  return { el, dispose() { saver?.flush(); saver?.dispose(); } };
}

export function shortUrl(u) { try { const x = new URL(u); return x.hostname.replace(/^www\./, ''); } catch { return u; } }
