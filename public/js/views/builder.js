// Plan builder (mobile-first). Autosaves drafts; publishing validates strictly on the server.
import { h, fill, icon, iconBtn, toast, confirmDialog, savedIndicator, makeSaver } from '../ui.js';
import { api, errorText } from '../api.js';
import { app, tFor, go, setUrlSilently, onCleanup } from '../state.js';
import { fmtSlot, todayIn, addDays, weekdayIndex } from '../shared/fmt.js';
import { newId, cleanBody, normalizeLink, LIMITS, isInvite } from '../shared/plan.js';
import { visibleLength, rawCap } from '../shared/richtext.js';
import { fmtEditor, fmtShortcuts } from '../fmt-edit.js';
import { renderAnswer, autoGrow } from './answer.js';

function nextWeekday(from, idx) { // idx: 0=Mon … 6=Sun, today counts
  const d = (idx - weekdayIndex(from) + 7) % 7;
  return addDays(from, d);
}

/** Answer buttons from a preset ([[label, tag], …]) with fresh ids. */
const presetReplies = (preset) => preset.replies.map(([label, tag]) => ({ id: newId(), label, tag }));
const presetsOf = (tp) => { const p = tp('b.replyPresetList'); return Array.isArray(p) ? p : []; };

/** New plans start as an invite: one time, my own answer buttons, auto-confirm on. */
function defaultDraft(lang, tz, tp) {
  const fri = nextWeekday(todayIn(tz), 4);
  return {
    lang, title: '',
    body: {
      type: 'invite', note: '', answerBy: '', autoConfirm: true,
      questions: [
        { id: newId(), kind: 'time', label: '', multi: false, allowOther: false, options: [{ id: newId(), date: fri, start: '18:00' }],
          replies: presetReplies(presetsOf(tp)[0] || { replies: [] }) },
      ],
    },
  };
}

/** existing: plan from the API (edit) or null (new). template: plan to duplicate. */
export async function renderBuilder(root, existing, template = null) {
  const t = await tFor(app.lang);              // builder chrome in my language
  let tp = await tFor(existing?.lang || template?.lang || app.lang); // content defaults in plan language

  let planId = existing?.id || null;
  let rev = existing?.rev || 0;
  const state = existing?.state || 'draft';
  const draft = existing
    ? { lang: existing.lang, title: existing.title, body: structuredClone(existing.body) }
    : template
      ? { lang: template.lang, title: template.title, body: { ...structuredClone(template.body), answerBy: '' } }
      : defaultDraft(app.lang, app.tz, tp);
  // Invites made before shared place/link kept them on their one time: lift them to the plan.
  if (isInvite(draft.body)) {
    const o = draft.body.questions[0]?.options[0];
    for (const k of ['place', 'link']) if (o?.[k] && !draft.body[k]) { draft.body[k] = o[k]; delete o[k]; }
  }

  const saved = savedIndicator(t);
  const payload = () => {
    const d = structuredClone(draft);
    if (state === 'open') { d.body = cleanBody(d.body); d.title ||= tp('b.headlinePh'); }
    return d;
  };
  async function saveNow(d) {
    if (!planId) {
      const r = await api('POST', '/api/plans', d);
      planId = r.plan.id; rev = r.plan.rev;
      setUrlSilently({ p: planId, v: 'edit' });
    } else {
      const r = await api('PUT', `/api/plans/${planId}`, { ...d, rev });
      rev = r.rev;
    }
  }
  const saver = makeSaver({
    delay: 900,
    save: saveNow,
    onState: (s, e) => {
      saved.set(s);
      if (s !== 'error') return;
      if (e?.code === 'conflict') { toast(t('err.conflict')); app.route(); return; }
      if (e?.status >= 400 && e.status < 500 && e.status !== 429) toast(errorText(t, e));
    },
  });
  onCleanup(() => { saver.flush(); saver.dispose(); });
  const changed = () => saver.schedule(payload());

  const main = h('main', { class: 'page builder' });
  root.replaceChildren(main);

  // ---------- generic bits ----------
  const field = (label, input, hint) => h('div', { class: 'field' }, h('label', { for: input.id }, label, hint && h('span', { class: 'opt-hint' }, ' · ', hint)), input);
  let uid = 0;
  const nid = (p) => `${p}-${++uid}`;
  function text(value, set, { ph = '', max = 80, multiline = false, cls = '', label } = {}) {
    const el = h(multiline ? 'textarea' : 'input', {
      id: nid('f'), class: 'input ' + cls, value: value || '', placeholder: ph, maxlength: max,
      'aria-label': label, rows: multiline ? 1 : null, type: multiline ? null : 'text', autocomplete: 'off',
      oninput: (e) => { set(e.target.value); if (multiline) autoGrow(e.target); changed(); },
    });
    return el;
  }
  function toggle(label, checked, set) {
    const id = nid('sw');
    return h('label', { class: 'switch', for: id },
      h('input', { type: 'checkbox', role: 'switch', id, checked, onchange: (e) => { set(e.target.checked); changed(); } }),
      h('span', { class: 'switch-track', 'aria-hidden': 'true' }), h('span', {}, label));
  }
  function move(arr, i, d) { const j = i + d; if (j < 0 || j >= arr.length) return; [arr[i], arr[j]] = [arr[j], arr[i]]; changed(); render(); }
  function rowTools(arr, i, onRemove) {
    return h('div', { class: 'row-tools' },
      iconBtn('up', t('common.moveUp'), () => move(arr, i, -1), i === 0 ? 'is-disabled' : ''),
      iconBtn('down', t('common.moveDown'), () => move(arr, i, 1), i === arr.length - 1 ? 'is-disabled' : ''),
      iconBtn('trash', t('common.remove'), onRemove));
  }
  function linkField(o) {
    const linkInput = text(o.link, (v) => { o.link = v; }, { ph: 'https://…', max: LIMITS.link });
    linkInput.type = 'url'; linkInput.inputMode = 'url';
    linkInput.addEventListener('blur', () => {
      const n = normalizeLink(linkInput.value);
      linkInput.setCustomValidity(linkInput.value && !n ? t('b.linkInvalid') : '');
      if (linkInput.value && !n) linkInput.reportValidity();
      o.link = n; if (n) linkInput.value = n;
      changed();
    });
    return linkInput;
  }
  /** shared: a time's overrides ("Vain tälle ajalle"), placeholders show the shared values. */
  const withShortcuts = (ta) => { fmtShortcuts(ta, tp); return ta; }; // formatted field: Ctrl/Cmd+B / I / K

  function details(o, { shared = false } = {}) {
    const open = !!(o.place || o.link || o.note);
    const linkInput = linkField(o);
    if (shared && draft.body.link) linkInput.placeholder = draft.body.link;
    return h('details', { class: 'opt-details', open },
      h('summary', {}, shared ? t('b.onlyThisTime') : t('common.details')),
      h('div', { class: 'details-grid' },
        field(t('b.place'), text(o.place, (v) => { o.place = v; }, { max: LIMITS.place, ph: shared ? draft.body.place || '' : '' })),
        field(t('b.link'), linkInput),
        field(t('b.optNote'), withShortcuts(text(o.note, (v) => { o.note = v; }, { max: rawCap(LIMITS.optNote), multiline: true })))));
  }
  const qs = () => draft.body.questions;
  function removeQuestion(i) {
    confirmDialog(t, { title: t('b.removeConfirm'), ok: t('common.remove'), danger: true }).then((ok) => {
      if (!ok) return; qs().splice(i, 1); changed(); render();
    });
  }
  function qTools(i) {
    return h('div', { class: 'row-tools' },
      iconBtn('up', t('common.moveUp'), () => move(qs(), i, -1), i === 0 ? 'is-disabled' : ''),
      iconBtn('down', t('common.moveDown'), () => move(qs(), i, 1), i === qs().length - 1 ? 'is-disabled' : ''),
      iconBtn('trash', t('b.removeQuestion'), () => removeQuestion(i)));
  }

  // ---------- sections ----------
  function basics() {
    const title = text(draft.title, (v) => { draft.title = v; }, { ph: tp('b.headlinePh'), max: LIMITS.title, cls: 'input-title' });
    // Kuvaus: lightweight formatting; the cap counts visible text (markers and link URLs don't)
    const counter = h('p', { class: 'fmt-count', 'aria-live': 'polite' });
    const paintCount = () => {
      const n = visibleLength(draft.body.note || '');
      counter.hidden = n < LIMITS.note * 0.8;
      counter.classList.toggle('over', n > LIMITS.note);
      counter.textContent = `${n}/${LIMITS.note}`;
    };
    const note = text(draft.body.note, (v) => { draft.body.note = v; paintCount(); }, { ph: tp('b.notePh'), max: rawCap(LIMITS.note), multiline: true });
    paintCount();
    const noteField = field(t('b.note'), note, t('common.optional'));
    noteField.append(fmtEditor(note, t, tp), h('p', { class: 'hint fmt-hint' }, t('b.fmtHint')), counter); // moves the textarea inside
    return h('section', { class: 'card' },
      field(t('b.headline'), title),
      noteField);
  }

  // Collapsed "Lisäasetukset": answer-by, plan language and (invites) "Voi ehdottaa muuta aikaa".
  // Opens by itself when something in it is set; stays as the user left it across re-renders.
  let advOpen = null;
  function advanced() {
    const by = h('input', { id: nid('f'), type: 'date', class: 'input', value: draft.body.answerBy || '', min: todayIn(app.tz),
      onchange: (e) => { draft.body.answerBy = e.target.value; changed(); } });
    const langSeg = h('div', { class: 'seg', role: 'group', 'aria-label': t('b.lang') },
      ['fi', 'en'].map((l) => h('button', { type: 'button', class: 'seg-btn', 'aria-pressed': String(draft.lang === l),
        onclick: async () => {
          if (draft.lang === l) return;
          const before = presetsOf(tp);
          draft.lang = l; tp = await tFor(l);
          translatePresetReplies(before, presetsOf(tp));
          changed(); render();
        } }, t('lang.' + l))));
    const invite = isInvite(draft.body);
    const q0 = qs()[0];
    if (advOpen === null) advOpen = !!(draft.body.answerBy || (invite && q0?.allowOther));
    const det = h('details', { class: 'card adv', open: advOpen },
      h('summary', {}, t('b.advanced')),
      h('div', { class: 'adv-body' },
        field(t('b.answerBy'), by, t('common.optional')),
        h('div', { class: 'field' }, h('span', { class: 'label' }, t('b.lang')), langSeg),
        invite && q0 && toggle(t('b.allowOtherTime'), q0.allowOther, (v) => { q0.allowOther = v; })));
    det.addEventListener('toggle', () => { advOpen = det.open; });
    return det;
  }

  /** Paikka + Linkki once for the whole plan (all times). */
  function sharedWhere() {
    const b = draft.body;
    return h('div', { class: 'shared-where' },
      field(t('b.place'), text(b.place, (v) => { b.place = v; }, { max: LIMITS.place }), t('common.optional')),
      field(t('b.link'), linkField(b), t('common.optional')),
      h('p', { class: 'hint' }, t('b.sharedHint')));
  }

  function timeCard(q, qi) {
    const list = h('ol', { class: 'b-list' }, q.options.map((o, i) => {
      const caption = h('div', { class: 'slot-caption' }, o.date && o.start ? fmtSlot(t, t.lang, o) : '—');
      const upd = () => { caption.textContent = o.date && o.start ? fmtSlot(t, t.lang, o) : '—'; changed(); };
      const date = h('input', { type: 'date', class: 'input', value: o.date, 'aria-label': t('b.date'), required: true, onchange: (e) => { o.date = e.target.value; upd(); } });
      const start = h('input', { type: 'time', class: 'input', value: o.start, step: 300, 'aria-label': t('b.start'), required: true, onchange: (e) => { o.start = e.target.value; upd(); } });
      const end = h('input', { type: 'time', class: 'input', value: o.end || '', step: 300, 'aria-label': t('b.end'), onchange: (e) => { o.end = e.target.value; upd(); } });
      return h('li', { class: 'b-item' },
        h('div', { class: 'b-item-head' }, caption, rowTools(q.options, i, () => { q.options.splice(i, 1); changed(); render(); })),
        h('div', { class: 'time-grid' },
          h('label', { class: 'mini' }, h('span', {}, t('b.date')), date),
          h('label', { class: 'mini' }, h('span', {}, t('b.start')), start),
          h('label', { class: 'mini' }, h('span', {}, t('b.end')), end)),
        details(o, { shared: true }));
    }));
    const today = todayIn(app.tz);
    const quick = [[4, '18:00'], [5, '12:00'], [5, '18:00'], [6, '14:00']].map(([wd, time]) => ({ date: nextWeekday(addDays(today, 1), wd), start: time }))
      .filter((s) => !q.options.some((o) => o.date === s.date && o.start === s.start));
    const full = q.options.length >= LIMITS.timeSlots;
    return h('section', { class: 'card b-q' },
      h('div', { class: 'card-head' }, h('h2', {}, icon('calendar'), t('b.times')), qTools(qi)),
      sharedWhere(),
      list,
      !full && h('div', { class: 'chips' },
        h('button', { type: 'button', class: 'btn small', onclick: () => {
          const last = q.options[q.options.length - 1];
          q.options.push(last ? { id: newId(), date: addDays(last.date || today, 1), start: last.start || '18:00', end: last.end } : { id: newId(), date: nextWeekday(today, 4), start: '18:00' });
          changed(); render({ focusQ: qi });
        } }, icon('plus'), t('b.addTime')),
        quick.map((s) => h('button', { type: 'button', class: 'chip', onclick: () => { q.options.push({ id: newId(), ...s }); changed(); render(); } }, '+ ', fmtSlot(t, t.lang, s)))),
      toggle(t('b.allowOtherTime'), q.allowOther, (v) => { q.allowOther = v; }));
  }

  function choiceCard(q, qi) {
    const isAct = q.role === 'activity';
    const ideas = isAct ? tp('starter.activities') : [];
    const list = h('ol', { class: 'b-list' }, q.options.map((o, i) => h('li', { class: 'b-item' },
      h('div', { class: 'b-item-head' },
        text(o.label, (v) => { o.label = v; }, { ph: tp('b.optionPh'), max: LIMITS.label, label: t('b.optionPh') }),
        rowTools(q.options, i, () => { q.options.splice(i, 1); changed(); render(); })),
      details(o))));
    const full = q.options.length >= LIMITS.options;
    const unusedIdeas = (Array.isArray(ideas) ? ideas : []).filter((x) => !q.options.some((o) => o.label === x));
    return h('section', { class: 'card b-q' },
      h('div', { class: 'card-head' }, h('h2', {}, isAct ? t('b.activity') : t('b.question')), qTools(qi)),
      field(t('b.question'), text(q.label, (v) => { q.label = v; }, { ph: isAct ? tp('q.activity') : tp('b.questionPh'), max: LIMITS.qLabel })),
      list,
      !full && h('div', { class: 'chips' },
        h('button', { type: 'button', class: 'btn small', onclick: () => { q.options.push({ id: newId(), label: '' }); changed(); render({ focusQ: qi }); } }, icon('plus'), t('b.addOption')),
        unusedIdeas.map((x) => h('button', { type: 'button', class: 'chip', onclick: () => { q.options.push({ id: newId(), label: x }); changed(); render(); } }, '+ ', x))),
      h('div', { class: 'toggles' },
        toggle(t('b.multi'), q.multi, (v) => { q.multi = v; }),
        toggle(t('b.allowOther'), q.allowOther, (v) => { q.allowOther = v; })));
  }

  function addQuestionCard() {
    const templates = tp('starter.questions');
    const canAdd = qs().length < LIMITS.questions;
    if (!canAdd) return null;
    const hasTime = qs().some((q) => q.kind === 'time');
    const hasAct = qs().some((q) => q.role === 'activity');
    const add = (q) => { qs().push({ id: newId(), multi: false, allowOther: false, label: '', options: [], kind: 'choice', ...q }); changed(); render({ focusQ: qs().length - 1, head: true }); };
    return h('section', { class: 'add-q' },
      h('div', { class: 'chips' },
        h('button', { type: 'button', class: 'btn', onclick: () => add({}) }, icon('plus'), t('b.addQuestion')),
        !hasTime && h('button', { type: 'button', class: 'btn', onclick: () => add({ kind: 'time', allowOther: true, options: [{ id: newId(), date: nextWeekday(todayIn(app.tz), 4), start: '18:00' }] }) }, icon('calendar'), t('b.times')),
        !hasAct && h('button', { type: 'button', class: 'btn', onclick: () => add({ role: 'activity', allowOther: true }) }, icon('plus'), t('b.addActivity'))),
      Array.isArray(templates) && h('div', { class: 'ideas' },
        h('p', { class: 'label' }, t('b.templates')),
        h('div', { class: 'chips' }, templates
          .filter((tq) => !qs().some((q) => q.label === tq.label))
          .map((tq) => h('button', { type: 'button', class: 'chip', onclick: () => add({ label: tq.label, multi: !!tq.multi, options: tq.options.map((l) => ({ id: newId(), label: l })) }) }, '+ ', tq.label)))));
  }

  // ---------- invite (default plan type) ----------
  const quickTimes = () => {
    const today = todayIn(app.tz);
    return [[4, '18:00'], [5, '12:00'], [5, '18:00'], [6, '14:00']].map(([wd, time]) => ({ date: nextWeekday(addDays(today, 1), wd), start: time }));
  };

  function inviteTimeCard(q) {
    const o = q.options[0];
    const caption = h('div', { class: 'slot-caption' });
    const paint = () => { caption.textContent = o.date && o.start ? fmtSlot(t, t.lang, o) : '—'; };
    const upd = () => { paint(); changed(); };
    paint();
    const date = h('input', { type: 'date', class: 'input', value: o.date, 'aria-label': t('b.date'), required: true, onchange: (e) => { o.date = e.target.value; upd(); } });
    const start = h('input', { type: 'time', class: 'input', value: o.start, step: 300, 'aria-label': t('b.start'), required: true, onchange: (e) => { o.start = e.target.value; upd(); } });
    const end = h('input', { type: 'time', class: 'input', value: o.end || '', step: 300, 'aria-label': t('b.end'), onchange: (e) => { o.end = e.target.value; upd(); } });
    const chips = quickTimes().filter((x) => !(x.date === o.date && x.start === o.start))
      .map((x) => h('button', { type: 'button', class: 'chip', onclick: () => { o.date = x.date; o.start = x.start; changed(); render(); } }, fmtSlot(t, t.lang, x)));
    return h('section', { class: 'card b-q' },
      h('div', { class: 'card-head' }, h('h2', {}, icon('calendar'), t('b.time'))),
      caption,
      h('div', { class: 'time-grid' },
        h('label', { class: 'mini' }, h('span', {}, t('b.date')), date),
        h('label', { class: 'mini' }, h('span', {}, t('b.start')), start),
        h('label', { class: 'mini' }, h('span', {}, t('b.end')), end)),
      h('div', { class: 'chips' }, chips),
      field(t('b.place'), text(draft.body.place, (v) => { draft.body.place = v; }, { max: LIMITS.place }), t('common.optional')),
      field(t('b.link'), linkField(draft.body), t('common.optional')));
  }

  function repliesCard(q) {
    const rs = q.replies;
    const needYes = h('p', { class: 'notice warn', role: 'status' }, t('b.replyNeedYes'));
    const paintNeedYes = () => { needYes.hidden = rs.some((r) => r.tag === 'yes'); };
    const list = h('ol', { class: 'b-list' }, rs.map((r, i) => {
      const counter = h('p', { class: 'reply-long' });
      const paintCounter = () => {
        const n = (r.label || '').length;
        counter.hidden = n <= LIMITS.replyLabelSoft;
        counter.textContent = t('b.replyLong', { n });
      };
      const input = text(r.label, (v) => { r.label = v; paintCounter(); }, { ph: tp('b.replyPh'), max: LIMITS.replyLabel, label: t('b.replyPh') });
      const tagBtns = ['yes', 'maybe', 'no'].map((v) => h('button', {
        type: 'button', class: `tri-btn small tri-${v}`, 'aria-pressed': String(r.tag === v), 'data-v': v,
        onclick: () => { r.tag = v; for (const b of tagBtns) b.setAttribute('aria-pressed', String(b.dataset.v === v)); paintNeedYes(); changed(); },
      }, t('a.' + v)));
      paintCounter();
      return h('li', { class: 'b-item reply-item' },
        input,
        counter,
        h('div', { class: 'reply-controls' },
          h('div', { class: 'tri tri-tags', role: 'group', 'aria-label': t('b.replyTag') }, tagBtns),
          h('div', { class: 'row-tools' },
            iconBtn('up', t('common.moveUp'), () => move(rs, i, -1), i === 0 ? 'is-disabled' : ''),
            iconBtn('down', t('common.moveDown'), () => move(rs, i, 1), i === rs.length - 1 ? 'is-disabled' : ''),
            iconBtn('trash', t('common.remove'), () => { if (rs.length <= LIMITS.minReplies) return; rs.splice(i, 1); changed(); render(); }, rs.length <= LIMITS.minReplies ? 'is-disabled' : ''))));
    }));
    paintNeedYes();
    // explains the switch only while it's on
    const autoHint = h('p', { class: 'hint', hidden: !draft.body.autoConfirm }, t('b.autoConfirmHint', { name: app.partner?.name || '' }));
    return h('section', { class: 'card b-q' },
      h('div', { class: 'card-head' }, h('h2', {}, t('b.replies'))),
      h('p', { class: 'hint' }, t('b.repliesHint')),
      h('div', { class: 'ideas' },
        h('p', { class: 'label' }, t('b.replyPresets')),
        h('div', { class: 'chips' }, presetsOf(tp).map((p) => h('button', { type: 'button', class: 'chip', onclick: () => {
          q.replies = presetReplies(p); changed(); render();
        } }, p.name)))),
      list,
      needYes,
      h('div', { class: 'chips' },
        rs.length < LIMITS.replies && h('button', { type: 'button', class: 'btn small', onclick: () => {
          rs.push({ id: newId(), label: '', tag: rs.some((r) => r.tag === 'yes') ? 'maybe' : 'yes' });
          changed(); render({ focusQ: 1 });
        } }, icon('plus'), t('b.addReply'))),
      h('div', { class: 'toggles' },
        toggle(t('b.autoConfirm'), draft.body.autoConfirm, (v) => { draft.body.autoConfirm = v; autoHint.hidden = !v; })),
      autoHint);
  }

  /** Language switch: buttons that are exactly a preset follow it into the new language. */
  function translatePresetReplies(before, after) {
    const q = isInvite(draft.body) && draft.body.questions[0];
    if (!q?.replies) return;
    const key = (list) => list.map((r) => `${r[0] ?? r.label}|${r[1] ?? r.tag}`).join('/');
    const i = before.findIndex((p) => key(p.replies) === key(q.replies));
    if (i > -1 && after[i]) q.replies = q.replies.map((r, j) => ({ ...r, label: after[i].replies[j][0] }));
  }

  /** "+ Lisää kysymys" on an invite: it becomes a poll (custom buttons and auto-confirm go away). */
  async function inviteToPoll() {
    if (!(await confirmDialog(t, { title: t('b.toPollTitle'), body: t('b.toPollBody'), ok: t('b.addQuestion') }))) return;
    const b = draft.body;
    delete b.type; delete b.autoConfirm;
    delete b.questions[0].replies;
    b.questions[0].allowOther = true;
    b.questions.push({ id: newId(), kind: 'choice', label: '', multi: false, allowOther: false, options: [] });
    changed(); render({ focusQ: b.questions.length - 1, head: true });
  }

  // ---------- preview & publish ----------
  async function preview() {
    const plan = { id: planId || 'preview', lang: draft.lang, title: draft.title || tp('b.headlinePh'), body: cleanBody(draft.body) };
    const v = renderAnswer({
      t: tp, plan, preview: true, creatorName: app.me.name, partnerName: app.partner?.name, tz: app.tz,
      onClosePreview: () => { v.el.remove(); main.hidden = false; scrollTo(0, 0); },
    });
    main.hidden = true;
    root.append(v.el);
    scrollTo(0, 0);
    v.el.querySelector('.preview-banner button')?.focus();
  }

  /** Save as a draft and go to the plan view (sending happens there, when I choose). */
  async function saveDraft(btn) {
    btn.disabled = true;
    try {
      await saver.settle();
      await saveNow(payload());
      saved.set('saved');
      toast(t('b.savedDraft'));
      go({ p: planId }, { replace: true });
    } catch (e) {
      toast(errorText(t, e));
      btn.disabled = false;
    }
  }

  async function done() {
    await saver.flush();
    go({ p: planId }, { replace: true });
  }

  // ---------- render ----------
  function render(focus = null) {
    const header = h('header', { class: 'topbar' },
      iconBtn('back', t('common.back'), async () => { await saver.flush(); planId ? go({ p: planId }) : go({}); }),
      h('span', { class: 'topbar-title' }, existing ? t('b.editTitle') : t('b.newTitle')),
      saved.el);
    const invite = isInvite(draft.body);
    const cards = invite
      ? [inviteTimeCard(qs()[0]), repliesCard(qs()[0])]
      : qs().map((q, i) => (q.kind === 'time' ? timeCard(q, i) : choiceCard(q, i)));
    const addCard = invite
      ? h('section', { class: 'add-q' }, h('div', { class: 'chips' },
        h('button', { type: 'button', class: 'btn', onclick: inviteToPoll }, icon('plus'), t('b.addQuestion'))))
      : addQuestionCard();
    const publishBtn = h('button', { type: 'button', class: 'btn primary', onclick: () => (state === 'draft' ? saveDraft(publishBtn) : done()) },
      state === 'draft' ? [icon('check'), t('b.save')] : [icon('check'), t('common.close')]);
    fill(main,
      header,
      state === 'open' && h('p', { class: 'notice' }, t('c.editWarn')),
      basics(),
      cards,
      advanced(),
      // an open invite can't turn into a poll (her answer is tied to the buttons)
      !(invite && state === 'open') && addCard,
      h('div', { class: 'actionbar' }, h('div', { class: 'actionbar-inner' },
        h('button', { type: 'button', class: 'btn', onclick: preview }, icon('eye'), t('b.preview')),
        publishBtn)));
    main.querySelectorAll('textarea').forEach(autoGrow);
    if (focus) {
      const card = main.querySelectorAll('.b-q')[focus.focusQ];
      const target = focus.head ? card?.querySelector('input') : card?.querySelector('.b-list > .b-item:last-child input');
      target?.focus();
      target?.scrollIntoView({ block: 'center' });
    }
  }
  render();
}
