// Tiny i18n helper shared by the browser and the Worker.
// Dictionaries are flat JSON: "key": "text with {vars}".
// Plurals: "key": { "one": "…", "other": "… {n} …" }  — call t(key, { n }).
// Arrays/objects (starter content) are returned as-is.

export const LANGS = ['fi', 'en'];

export function makeT(dict, fallback, lang) {
  const plural = new Intl.PluralRules(lang === 'en' ? 'en' : 'fi');
  const fill = (s, vars) => (vars ? s.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? '')) : s);
  function t(key, vars) {
    let s = dict?.[key] ?? fallback?.[key];
    if (s == null) return key;
    if (Array.isArray(s)) return s;
    if (typeof s === 'object') {
      if (vars && typeof vars.n === 'number') s = s[plural.select(vars.n)] ?? s.other;
      else return s;
    }
    return fill(String(s), vars);
  }
  t.lang = lang;
  return t;
}
