// Copy rules for the translation files (no server needed).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const load = (lang) => JSON.parse(readFileSync(new URL(`../public/i18n/${lang}.json`, import.meta.url), 'utf8'));

/** Every string in a (possibly nested) i18n value, with its key path. */
function* strings(value, path) {
  if (typeof value === 'string') yield [path, value];
  else if (Array.isArray(value)) for (const [i, v] of value.entries()) yield* strings(v, `${path}[${i}]`);
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) yield* strings(v, path ? `${path}.${k}` : k);
}

for (const lang of ['fi', 'en']) {
  test(`${lang}: no spaced dashes (" – " / " — ") in any string`, () => {
    // An en dash is fine inside ranges (18.00–21.00); a dash between words with spaces is not.
    const bad = [...strings(load(lang), '')].filter(([, s]) => / [–—](\s|$)|(^|\s)[–—] /.test(s));
    assert.deepEqual(bad, [], 'rewrite with a period, comma or colon');
  });
}

test('fi and en have the same keys', () => {
  const fi = Object.keys(load('fi')).sort();
  const en = Object.keys(load('en')).sort();
  assert.deepEqual(fi.filter((k) => !en.includes(k)), []);
  assert.deepEqual(en.filter((k) => !fi.includes(k)), []);
});
