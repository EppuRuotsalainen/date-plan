// Lightweight formatting for the description (Kuvaus), option notes and the lock-in note.
// Shared by the Worker and the browser; no dependency.
//
//   **bold**   *italic*   _italic_ (only at word boundaries)   ~~strike~~
//   [text](https://…)   bare https://… links   line breaks   "- " list items
//
// Nothing else. The text is parsed into a tiny tree of allowed nodes; every renderer escapes all
// text itself, so raw HTML can never pass through. Unbalanced markers stay literal text. Only
// https links are recognised (no javascript:, data:, http:). Link texts are plain (no nesting).
//
// Tree:  blocks: [{ t: 'p', lines: [inline[]] } | { t: 'ul', items: [inline[]] }]
//        inline: { t: 'text', v } | { t: 'b'|'i'|'s', c: inline[] } | { t: 'a', href, v }

const MAX_DEPTH = 4;
const LINK_RE = /\[([^[\]\n]{1,200})\]\((https:\/\/[^\s()<>"'`\\]{1,500})\)/y;
const BARE_RE = /https:\/\/[^\s<>"'`\\]{1,500}/y;
const WORD = /[\p{L}\p{N}_]/u;

/** A link needs a valid https URL with a real host (e.g. "https://" alone or "https://x" stay text). */
export function validHttpsUrl(u) {
  try {
    const url = new URL(u);
    return url.protocol === 'https:' && !url.username && !url.password
      && /^([\p{L}\p{N}](?:[\p{L}\p{N}-]*[\p{L}\p{N}])?\.)+[\p{L}\p{N}-]{2,}$/u.test(url.hostname);
  } catch { return false; }
}

/** A bare URL without trailing punctuation (and without an unmatched closing parenthesis). */
function trimUrl(u) {
  let s = u.replace(/[.,;:!?…]+$/, '');
  while (s.endsWith(')') && (s.match(/\(/g) || []).length < (s.match(/\)/g) || []).length) s = s.slice(0, -1);
  return s;
}

/** Closing marker for an emphasis opened at i (content: no surrounding spaces, not empty). */
function findClose(src, from, marker, single) {
  for (let j = from; j <= src.length - marker.length; j++) {
    if (src.startsWith(marker, j)) {
      if (single && src[j + 1] === marker) { j++; continue; } // "*" must not be part of "**"
      if (j === from || /\s/.test(src[j - 1])) continue;       // "**x **" doesn't close
      if (marker === '_' && j + 1 < src.length && WORD.test(src[j + 1])) continue; // _x_y: not at a boundary
      return j;
    }
  }
  return -1;
}

export function parseInline(src, depth = 0) {
  const out = [];
  let text = '';
  const flush = () => { if (text) { out.push({ t: 'text', v: text }); text = ''; } };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (ch === '[') {
      LINK_RE.lastIndex = i;
      const m = LINK_RE.exec(src);
      if (m && validHttpsUrl(m[2])) { flush(); out.push({ t: 'a', href: m[2], v: m[1] }); i += m[0].length; continue; }
    }
    // a bare link starts a "word" (not "xhttps://…" or ".../https://…")
    if (ch === 'h' && src.startsWith('https://', i) && (i === 0 || !/[\p{L}\p{N}_/]/u.test(src[i - 1]))) {
      BARE_RE.lastIndex = i;
      const m = BARE_RE.exec(src);
      if (m) {
        const u = trimUrl(m[0]);
        if (validHttpsUrl(u)) { flush(); out.push({ t: 'a', href: u, v: u }); i += u.length; continue; }
      }
    }
    if (depth < MAX_DEPTH) {
      let marker = null, type = null;
      if (src.startsWith('**', i)) { marker = '**'; type = 'b'; }
      else if (src.startsWith('~~', i)) { marker = '~~'; type = 's'; }
      else if (ch === '*') { marker = '*'; type = 'i'; }
      else if (ch === '_' && (i === 0 || !WORD.test(src[i - 1]))) { marker = '_'; type = 'i'; }
      if (marker) {
        const start = i + marker.length;
        if (start < src.length && !/\s/.test(src[start])) {
          const end = findClose(src, start, marker, marker.length === 1);
          if (end > start) {
            flush();
            out.push({ t: type, c: parseInline(src.slice(start, end), depth + 1) });
            i = end + marker.length;
            continue;
          }
        }
        text += marker; // unbalanced: literal
        i += marker.length;
        continue;
      }
    }
    text += ch;
    i++;
  }
  flush();
  return out;
}

export function parseRich(src) {
  const blocks = [];
  let p = null, ul = null, gap = false; // gap: a blank line came before this block
  for (const raw of String(src ?? '').replace(/\r\n?/g, '\n').split('\n')) {
    const line = raw.replace(/\s+$/, '');
    const item = /^\s*[-•]\s+(.*)$/.exec(line);
    if (item) {
      p = null;
      if (!ul) { blocks.push(ul = { t: 'ul', items: [], gap }); gap = false; }
      ul.items.push(parseInline(item[1]));
      continue;
    }
    ul = null;
    if (!line.trim()) { p = null; gap = blocks.length > 0; continue; } // blank line: new paragraph
    if (!p) { blocks.push(p = { t: 'p', lines: [], gap }); gap = false; }
    p.lines.push(parseInline(line));
  }
  return blocks;
}

// ---------------- renderers ----------------

export const escHtml = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function inlineTo(nodes, r) {
  return nodes.map((n) => (n.t === 'text' ? r.text(n.v) : n.t === 'a' ? r.link(n.href, n.v) : r.mark(n.t, inlineTo(n.c, r)))).join('');
}
function blocksTo(blocks, r) {
  return blocks.map((b, i) => (i ? (b.gap ? r.br + r.br : r.br) : '') + (b.t === 'ul'
    ? b.items.map((it) => r.item(inlineTo(it, r))).join(r.br)
    : b.lines.map((l) => inlineTo(l, r)).join(r.br))).join('');
}

const TG = {
  text: escHtml,
  link: (href, v) => `<a href="${escHtml(href)}">${escHtml(v)}</a>`,
  mark: (t, inner) => `<${t}>${inner}</${t}>`,
  item: (s) => `• ${s}`,
  br: '\n',
};
/** Telegram parse_mode HTML: only <b>, <i>, <s>, <a href>; everything else escaped. */
export const richTelegram = (src) => blocksTo(parseRich(src), TG);

/** Safe HTML string (tests, and anywhere a string is needed). Links open in a new tab. */
export const richHtml = (src) => parseRich(src).map((b) => (b.t === 'ul'
  ? `<ul>${b.items.map((it) => `<li>${inlineTo(it, HTMLR)}</li>`).join('')}</ul>`
  : `<p>${b.lines.map((l) => inlineTo(l, HTMLR)).join('<br>')}</p>`)).join('');
const HTMLR = {
  text: escHtml,
  link: (href, v) => `<a href="${escHtml(href)}" target="_blank" rel="noopener noreferrer">${escHtml(v)}</a>`,
  mark: (t, inner) => `<${{ b: 'strong', i: 'em', s: 's' }[t]}>${inner}</${{ b: 'strong', i: 'em', s: 's' }[t]}>`,
};

const PLAIN = {
  text: (s) => s,
  link: (href, v) => (v === href ? href : `${v} (${href})`),
  mark: (t, inner) => inner,
  item: (s) => `- ${s}`,
  br: '\n',
};
/** Plain text (.ics, Google Calendar): markers removed, links as "text (url)". */
export const richPlain = (src) => blocksTo(parseRich(src), PLAIN);

const VISIBLE = { ...PLAIN, link: (href, v) => v, item: (s) => `• ${s}` };
/** Length of what a reader sees (Telegram counts link texts, not their URLs). Used for the caps. */
export const visibleLength = (src) => [...blocksTo(parseRich(src), VISIBLE)].length;

/** The raw text may be longer than the visible cap (markup, link URLs), but not unboundedly. */
export const rawCap = (visibleCap) => visibleCap * 3;

const unesc = (s) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&');
/**
 * Telegram allows 4096 characters of visible text per message. Our caps keep every message far
 * below that; if one ever got close, it is sent as escaped plain text, shortened, rather than
 * as HTML cut in the middle of a tag.
 */
export function fitTelegramHtml(html, max = 4096) {
  const visible = unesc(String(html).replace(/<[^>]*>/g, ''));
  if ([...visible].length <= max) return html;
  return escHtml([...visible].slice(0, max - 1).join('') + '…');
}
