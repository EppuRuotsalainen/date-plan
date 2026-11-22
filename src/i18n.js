// Server-side translations: the same JSON files the browser loads (bundled by wrangler).
import fi from '../public/i18n/fi.json';
import en from '../public/i18n/en.json';
import { makeT } from '../public/js/shared/i18n.js';

const DICTS = { fi, en };
const cache = new Map();

export function tFor(lang) {
  const l = DICTS[lang] ? lang : 'fi';
  if (!cache.has(l)) cache.set(l, makeT(DICTS[l], fi, l));
  return cache.get(l);
}
export const memberLang = (env, m) => m?.lang || env.DEFAULT_LANG || 'fi';
