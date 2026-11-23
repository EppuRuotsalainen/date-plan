// Formatted text (description, option notes, lock-in note) as DOM nodes, built from the shared
// parser's tree with h(): text is always a text node, so no HTML string is ever inserted.
// Links are https only; in the Mini App they open via Telegram.WebApp.openLink (system browser).
import { h } from './ui.js';
import { app } from './state.js';
import { parseRich } from './shared/richtext.js';

function inline(nodes) {
  return nodes.map((n) => {
    if (n.t === 'text') return n.v;
    if (n.t === 'a') {
      return h('a', {
        href: n.href, target: '_blank', rel: 'noopener noreferrer',
        onclick: (e) => { if (app.tg?.openLink) { e.preventDefault(); app.tg.openLink(n.href); } },
      }, n.v);
    }
    return h({ b: 'strong', i: 'em', s: 's' }[n.t], {}, inline(n.c));
  });
}

/** Block content (paragraphs, lists) for a container element. */
export function richBlocks(src) {
  return parseRich(src).map((b) => (b.t === 'ul'
    ? h('ul', { class: 'rich-list' }, b.items.map((it) => h('li', {}, inline(it))))
    : h('p', {}, b.lines.flatMap((l, i) => (i ? [h('br'), ...inline(l)] : inline(l))))));
}

/** Inline content (inside a line or a span): line breaks as <br>, list items as "• " lines. */
export function richInline(src) {
  const out = [];
  for (const b of parseRich(src)) {
    if (out.length) out.push(h('br'));
    const lines = b.t === 'ul' ? b.items.map((it) => ['• ', ...inline(it)]) : b.lines.map(inline);
    lines.forEach((l, i) => { if (i) out.push(h('br')); out.push(...l); });
  }
  return out;
}
