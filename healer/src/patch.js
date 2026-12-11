import fs from 'node:fs/promises';
import path from 'node:path';
import { m } from './i18n.js';

/** @typedef {{ file: string, search: string, replace: string }} Edit */

export class PatchError extends Error {}

/**
 * Bezpieczna ścieżka wewnątrz root (bez wychodzenia poza katalog).
 * @param {string} root @param {string} file
 */
export function resolveInside(root, file) {
  const abs = path.resolve(root, file);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) throw new PatchError(m.pathOutside(file));
  return abs;
}

function countOccurrences(haystack, needle) {
  if (!needle) return 0;
  let n = 0;
  for (let i = haystack.indexOf(needle); i !== -1; i = haystack.indexOf(needle, i + needle.length)) n++;
  return n;
}

/**
 * Stosuje edycje search/replace. Każdy `search` musi wystąpić dokładnie raz.
 * Zwraca stan plików przed i po, po jednym wpisie na plik.
 * @param {string} root @param {Edit[]} edits
 * @returns {Promise<{ file: string, before: string, after: string }[]>}
 */
export async function applyEdits(root, edits) {
  /** @type {Map<string, { before: string, after: string }>} */
  const files = new Map();
  for (const edit of edits) {
    const abs = resolveInside(root, edit.file);
    let state = files.get(edit.file);
    if (!state) {
      const text = await fs.readFile(abs, 'utf8');
      state = { before: text, after: text };
      files.set(edit.file, state);
    }
    const eol = state.after.includes('\r\n') ? '\r\n' : '\n';
    const search = edit.search.replace(/\r?\n/g, eol);
    const replace = edit.replace.replace(/\r?\n/g, eol);
    const n = countOccurrences(state.after, search);
    if (n !== 1) throw new PatchError(m.occurrences(edit.file, n));
    state.after = state.after.replace(search, () => replace);
  }
  for (const [file, state] of files) await fs.writeFile(resolveInside(root, file), state.after, 'utf8');
  return [...files].map(([file, s]) => ({ file, ...s }));
}

/**
 * Przywraca pliki do stanu sprzed edycji.
 * @param {string} root @param {{ file: string, before: string }[]} changes
 */
export async function revertChanges(root, changes) {
  for (const c of changes) await fs.writeFile(resolveInside(root, c.file), c.before, 'utf8');
}

/**
 * Prosty diff jednego bloku zmian w stylu unified (wspólny prefiks/sufiks + kontekst).
 * @param {string} file @param {string} before @param {string} after
 */
export function unifiedDiff(file, before, after, context = 2) {
  const a = before.split(/\r?\n/);
  const b = after.split(/\r?\n/);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length - 1;
  let endB = b.length - 1;
  while (endA >= start && endB >= start && a[endA] === b[endB]) { endA--; endB--; }
  const from = Math.max(0, start - context);
  const toA = Math.min(a.length - 1, endA + context);
  const out = [`--- a/${file}`, `+++ b/${file}`, `@@ -${from + 1} +${from + 1} @@`];
  for (let i = from; i < start; i++) out.push(` ${a[i]}`);
  for (let i = start; i <= endA; i++) out.push(`-${a[i]}`);
  for (let i = start; i <= endB; i++) out.push(`+${b[i]}`);
  for (let i = endA + 1; i <= toA; i++) out.push(` ${a[i]}`);
  return out.join('\n');
}
