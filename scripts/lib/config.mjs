// Reads wrangler.jsonc (comments + trailing commas) for the scripts. `env` = undefined (production) or "staging".
import { readFileSync } from 'node:fs';

function stripJsonc(s) {
  let out = '', i = 0, inStr = false;
  while (i < s.length) {
    const c = s[i];
    if (inStr) {
      out += c;
      if (c === '\\') { out += s[i + 1]; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && s[i + 1] === '/') { while (i < s.length && s[i] !== '\n') i++; continue; }
    if (c === '/' && s[i + 1] === '*') { i = s.indexOf('*/', i + 2) + 2; continue; }
    out += c;
    i++;
  }
  return out.replace(/,(\s*[}\]])/g, '$1');
}

export function readConfig(env) {
  const cfg = JSON.parse(stripJsonc(readFileSync(new URL('../../wrangler.jsonc', import.meta.url), 'utf8')));
  const e = env ? cfg.env?.[env] : cfg;
  if (!e) throw new Error(`No env "${env}" in wrangler.jsonc`);
  return {
    env: env || null,
    workerName: e.name || cfg.name,
    dbName: e.d1_databases?.[0]?.database_name,
    appUrl: (e.vars?.APP_URL || '').replace(/\/+$/, ''),
    defaultLang: e.vars?.DEFAULT_LANG || cfg.vars?.DEFAULT_LANG || 'fi',
    envArgs: env ? ['--env', env] : ['--env='], // '--env=' = the top-level (production) environment, explicitly (no wrangler warning)
  };
}
