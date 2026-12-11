import fs from 'node:fs/promises';
import { resolveInside } from '../patch.js';
import { m as t } from '../i18n.js';

/**
 * Dostawca regułowy: działa offline, obsługuje wąski zestaw typowych błędów JS/TS.
 * Zwraca jedną propozycję (tylko w pierwszej próbie) albo null.
 */
export const rulesProvider = {
  name: 'rules',
  /**
   * @param {{ event: import('../parse.js').ErrorEvent, root: string, attempt: number }} ctx
   */
  async propose({ event, root, attempt }) {
    if (attempt > 1 || !event.file || !event.line) return null;
    let text;
    try { text = await fs.readFile(resolveInside(root, event.file), 'utf8'); } catch { return null; }
    const lines = text.split(/\r?\n/);
    const original = lines[event.line - 1];
    if (original === undefined) return null;

    const fixed = fixUndefinedProperty(event, original) ?? fixNotAFunction(event, original);
    if (!fixed || fixed.line === original) return null;

    // Fragment musi być unikalny w pliku; w razie potrzeby dołącz poprzednią linię.
    let search = original;
    let replace = fixed.line;
    if (text.split(original).length - 1 !== 1 && event.line > 1) {
      search = `${lines[event.line - 2]}\n${original}`;
      replace = `${lines[event.line - 2]}\n${fixed.line}`;
    }
    return { rationale: fixed.rationale, edits: [{ file: event.file, search, replace }] };
  },
};

const IDENT_CHAIN = '[A-Za-z_$][\\w$]*(?:(?:\\?\\.|\\.)[A-Za-z_$][\\w$]*|\\[[^\\]]+\\])*';

function fixUndefinedProperty(event, line) {
  const m = /Cannot read propert(?:y|ies) of (undefined|null) \(reading '([^']+)'\)/.exec(event.message);
  if (event.kind !== 'TypeError' || !m) return null;
  const prop = m[2];
  const re = new RegExp(`(${IDENT_CHAIN})\\.(${escapeRe(prop)})\\b`);
  const hit = re.exec(line);
  if (!hit) return null;
  let replacement = `${hit[1]}?.${prop}`;
  const rest = line.slice(hit.index + hit[0].length);
  if (prop === 'length' && !/^\s*(\?\?|\|\|)/.test(rest)) replacement = `${replacement} ?? 0`;
  return {
    line: line.slice(0, hit.index) + replacement + rest,
    rationale: t.ruleUndefined(hit[1], m[1], prop),
  };
}

function fixNotAFunction(event, line) {
  const m = /^([\w$.?]+) is not a function$/.exec(event.message);
  if (event.kind !== 'TypeError' || !m) return null;
  const callee = m[1].replace(/\?\./g, '.');
  const re = new RegExp(`${escapeRe(callee)}\\s*\\(`);
  const hit = re.exec(line);
  if (!hit) return null;
  return {
    line: line.slice(0, hit.index) + `${callee}?.(` + line.slice(hit.index + hit[0].length),
    rationale: t.ruleNotFn(callee),
  };
}

function escapeRe(s) {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
