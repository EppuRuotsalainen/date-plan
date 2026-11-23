// Lightweight formatting: safety (XSS), Telegram HTML validity, plain text for .ics, underscores.
// No server needed.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { richTelegram, richHtml, richPlain, visibleLength, fitTelegramHtml, parseRich } from '../public/js/shared/richtext.js';
import { buildIcs } from '../public/js/shared/ics.js';

/** Telegram parse_mode HTML that we allow: only <b>, <i>, <s>, <a href="https://…">, balanced, entities escaped. */
function validTelegram(s) {
  const outside = s.replace(/<\/?(b|i|s)>|<a href="https:\/\/[^"<>]*">|<\/a>/g, '');
  if (/[<>]/.test(outside)) return false;                            // no other tag, no stray < >
  if (/&(?!(amp|lt|gt|quot);)/.test(s)) return false;                 // every & is an entity
  const stack = [];
  for (const m of s.matchAll(/<(\/?)(b|i|s|a)\b[^>]*>/g)) {
    if (m[1]) { if (stack.pop() !== m[2]) return false; } else stack.push(m[2]);
  }
  return stack.length === 0;
}
const hrefs = (html) => [...html.matchAll(/href="([^"]*)"/g)].map((m) => m[1]);

test('formatting: bold, italic (* and _), strikethrough, links, line breaks, lists', () => {
  assert.equal(richTelegram('**B** *i* _j_ ~~s~~'), '<b>B</b> <i>i</i> <i>j</i> <s>s</s>');
  assert.equal(richTelegram('[Kino](https://finnkino.fi)'), '<a href="https://finnkino.fi">Kino</a>');
  assert.equal(richTelegram('katso https://ex.com/sivu.'), 'katso <a href="https://ex.com/sivu">https://ex.com/sivu</a>.');
  assert.equal(richTelegram('rivi 1\nrivi 2\n\n- a\n- **b**'), 'rivi 1\nrivi 2\n\n• a\n• <b>b</b>');
  assert.equal(richHtml('- a\n- b'), '<ul><li>a</li><li>b</li></ul>');
  assert.equal(richHtml('[x](https://a.fi)'), '<p><a href="https://a.fi" target="_blank" rel="noopener noreferrer">x</a></p>');
  assert.equal(richTelegram('**sisällä *kursiivi* myös**'), '<b>sisällä <i>kursiivi</i> myös</b>');
});

test('underscores: only at word boundaries; never inside words or URLs', () => {
  assert.equal(richTelegram('snake_case_name'), 'snake_case_name');
  assert.equal(richTelegram('file_name_v2.txt'), 'file_name_v2.txt');
  assert.equal(richTelegram('https://ex.com/a_b_c?x=y_z'), '<a href="https://ex.com/a_b_c?x=y_z">https://ex.com/a_b_c?x=y_z</a>');
  assert.equal(richTelegram('[linkki](https://ex.com/_hidden_/x_y)'), '<a href="https://ex.com/_hidden_/x_y">linkki</a>');
  assert.equal(richTelegram('_tämä_ on kursiivia'), '<i>tämä</i> on kursiivia');
  assert.equal(richTelegram('2 * 3 * 4 ja a*b'), '2 * 3 * 4 ja a*b', 'spaced or in-word asterisks stay');
});

test('XSS: script tags, javascript: links, attribute injection are inert', () => {
  for (const s of [
    '<script>alert(1)</script>', '<img src=x onerror=alert(1)>', '**<b onclick=x>**',
    '[x](javascript:alert(1))', '[x](JAVASCRIPT:alert(1))', '[x](data:text/html,<script>)', '[x](http://insecure.fi)',
    '[x](https://a.fi" onmouseover="alert(1))', 'https://a.fi/"><script>alert(1)</script>', "[x](https://a.fi'onmouseover='y)",
    '[a](https://a.fi)[b](https://b.fi)', '&amp; &lt;b&gt; & <',
  ]) {
    const tg = richTelegram(s);
    const html = richHtml(s);
    assert.ok(validTelegram(tg), `Telegram HTML valid for ${s}: ${tg}`);
    // real tags (not escaped text) may only be ours, and never carry an event handler
    for (const out of [tg, html]) {
      for (const tag of out.match(/<[^>]+>/g) || []) {
        assert.match(tag, /^<\/?(b|i|s|a|p|ul|li|br|strong|em)(\s|>)/, `unexpected tag ${tag} in ${out}`);
        assert.ok(!/\son\w+=/i.test(tag), `event handler in ${tag}`);
      }
    }
    for (const href of [...hrefs(tg), ...hrefs(html)]) assert.match(href, /^https:\/\/[^"\s<>]+$/, `only https links: ${href}`);
  }
  assert.equal(richTelegram('[x](javascript:alert(1))'), '[x](javascript:alert(1))', 'not a link, just text');
});

test('nested and unbalanced markers always give well-formed output (fuzz)', () => {
  let seed = 42;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const parts = ['*', '**', '_', '~~', '[', ']', '(', ')', 'https://ex.com/a_b', 'javascript:', 'x', 'ä', ' ', '\n', '- ', '<', '>', '"', "'", '&', '`'];
  for (let n = 0; n < 3000; n++) {
    let s = '';
    for (let k = Math.floor(rnd() * 25); k > 0; k--) s += parts[Math.floor(rnd() * parts.length)];
    const tg = richTelegram(s);
    assert.ok(validTelegram(tg), `fuzz ${JSON.stringify(s)} → ${tg}`);
    for (const href of hrefs(richHtml(s))) assert.match(href, /^https:\/\//);
  }
  for (const s of ['**auki', '*auki', '~~auki', '_auki', '**a *b** c*', '***x***', '****', '__x__', '[x](https://a.fi']) {
    assert.ok(validTelegram(richTelegram(s)), s);
  }
});

test('.ics and Google details: plain text, links as "text (url)"', () => {
  assert.equal(richPlain('**Liput** mä hoidan: [Finnkino](https://finnkino.fi) ~~pe~~\n- popcornit'), 'Liput mä hoidan: Finnkino (https://finnkino.fi) pe\n- popcornit');
  const ics = buildIcs({
    t: (k, p) => (k === 'tg.activity' ? `Tekeminen: ${p.activity}` : k), planId: 'AbCdEfGhIjKl', title: 'Leffa',
    confirmed: { date: '2026-12-04', start: '18:00', note: '**Varaan** [pöydän](https://ravintola.fi/v_1)', slotNote: '', activityNote: '', link: '' }, seq: 1, tz: 'Europe/Helsinki',
  });
  const desc = ics.split('\r\n').filter((l) => l.startsWith('DESCRIPTION') || l.startsWith(' ')).join('').replace(/\r\n /g, '');
  assert.ok(desc.includes('Varaan pöydän (https://ravintola.fi/v_1)'), desc);
  assert.ok(!/\*\*|\[|\]\(/.test(desc), 'no markers in the calendar');
});

test('length caps count visible text; Telegram messages never exceed 4096 characters', () => {
  assert.equal(visibleLength('**abc**'), 3);
  assert.equal(visibleLength('[Kino](https://finnkino.fi/a/very/long/path)'), 4, 'link URL not counted');
  assert.equal(visibleLength('https://ex.com'), 14, 'bare URL is visible');
  const long = 'x'.repeat(5000);
  const fitted = fitTelegramHtml(`<b>${long}</b>`);
  assert.ok([...fitted].length <= 4096 && validTelegram(fitted), 'long message → plain, shortened');
  assert.equal(fitTelegramHtml('<b>ok</b>'), '<b>ok</b>');
  // worst case we allow: 500 visible + 3 × 300 visible notes, all formatted, far below the limit
  const note = '**' + 'ä'.repeat(296) + '**';
  assert.ok(visibleLength(note) <= 300 && [...richTelegram(note).replace(/<[^>]+>/g, '')].length === 296);
});

test('parser output only has the allowed node types', () => {
  const kinds = new Set();
  const walk = (nodes) => nodes.forEach((n) => { kinds.add(n.t); if (n.c) walk(n.c); });
  for (const b of parseRich('**a** *b* _c_ ~~d~~ [e](https://e.fi) https://f.fi <g>\n- h')) (b.t === 'ul' ? b.items : b.lines).forEach(walk);
  assert.deepEqual([...kinds].sort(), ['a', 'b', 'i', 's', 'text']);
});

test('a link needs a valid https URL with a host; otherwise the text stays literal', () => {
  for (const s of ['[x](https://)', 'https://', 'https://x', '[x](https://.)', '[x](https://-a.fi)', 'https://user:pw@evil.fi', 'https://localhost', '[x](https://a)']) {
    assert.ok(!richTelegram(s).includes('<a '), `not a link: ${s} → ${richTelegram(s)}`);
  }
  assert.equal(richTelegram('[linkki](https://)'), '[linkki](https://)', 'the toolbar placeholder before a URL is typed');
  for (const s of ['https://example.com', '[Kino](https://www.finnkino.fi/x_y)', 'https://äänet.fi/a', 'https://sub.domain.co.uk/path?q=1']) {
    assert.ok(richTelegram(s).includes('<a href="https://'), `link: ${s}`);
  }
});
