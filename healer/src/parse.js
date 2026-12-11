import path from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * @typedef {{ kind: string, message: string, file: string | null, line: number | null, column: number | null, key: string }} ErrorEvent
 */

const ERROR_LINE = /^\s*(?:Uncaught\s+)?([A-Z][A-Za-z0-9]*(?:Error|Exception))(?:\s*\[[^\]]*\])?:\s*(.+?)\s*$/;
const NODE_FRAME = /\bat\s+(?:.*?\()?((?:file:\/\/\/?)?(?:[A-Za-z]:)?[^():\s][^():]*?\.(?:[cm]?[jt]sx?)):(\d+):(\d+)\)?\s*$/;
const TS_PAREN = /^(.+?\.(?:tsx?|mts|cts))\((\d+),(\d+)\):\s+error\s+(TS\d+):\s*(.+)$/;
const TS_COLON = /^(.+?\.(?:tsx?|mts|cts)):(\d+):(\d+)\s+-\s+error\s+(TS\d+):\s*(.+)$/;
const PY_FRAME = /^\s*File "(.+?)", line (\d+)/;

function toRelative(rawFile, root) {
  let file = rawFile.trim();
  if (file.startsWith('file:')) {
    try { file = fileURLToPath(file); } catch { return null; }
  }
  const abs = path.resolve(root, file);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null;
  const norm = rel.split(path.sep).join('/');
  if (/(^|\/)node_modules\//.test(norm) || norm.startsWith('node:')) return null;
  return norm;
}

function makeKey(kind, message, file) {
  return `${kind}|${message}|${file ?? ''}`;
}

/**
 * Wyodrębnia zdarzenia błędów z wyjścia komendy, z plikami względnymi do root.
 * @param {string} output
 * @param {string} root
 * @returns {ErrorEvent[]}
 */
export function parseErrors(output, root) {
  const lines = output.split(/\r?\n/);
  /** @type {Map<string, ErrorEvent & { count: number }>} */
  const found = new Map();
  const add = (ev) => {
    const prev = found.get(ev.key);
    if (prev) prev.count += 1;
    else found.set(ev.key, { ...ev, count: 1 });
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];

    const ts = TS_PAREN.exec(line) || TS_COLON.exec(line);
    if (ts) {
      const file = toRelative(ts[1], root);
      const kind = ts[4];
      const message = ts[5];
      add({ kind, message, file, line: Number(ts[2]), column: Number(ts[3]), key: makeKey(kind, message, file) });
      continue;
    }

    const err = ERROR_LINE.exec(line);
    if (!err) continue;
    const [, kind, message] = err;

    // Node: ramki stosu poniżej komunikatu.
    let loc = null;
    for (let j = i + 1; j < Math.min(lines.length, i + 40); j++) {
      const frame = NODE_FRAME.exec(lines[j]);
      if (!frame) {
        if (lines[j].trim() === '' || ERROR_LINE.test(lines[j])) break;
        continue;
      }
      const file = toRelative(frame[1], root);
      if (file) { loc = { file, line: Number(frame[2]), column: Number(frame[3]) }; break; }
    }

    // Python: ramki „File …” powyżej komunikatu; bierzemy ostatnią w projekcie.
    if (!loc) {
      for (let j = i - 1; j >= Math.max(0, i - 60); j--) {
        const frame = PY_FRAME.exec(lines[j]);
        if (!frame) continue;
        const file = toRelative(frame[1], root);
        if (file) { loc = { file, line: Number(frame[2]), column: null }; break; }
      }
    }

    const file = loc?.file ?? null;
    add({ kind, message, file, line: loc?.line ?? null, column: loc?.column ?? null, key: makeKey(kind, message, file) });
  }

  // Zdarzenia z lokalizacją w projekcie najpierw.
  return [...found.values()].sort((a, b) => Number(b.file !== null) - Number(a.file !== null));
}

/**
 * Liczba nieudanych testów, jeśli da się ją odczytać; inaczej null.
 * @param {string} output
 * @returns {number | null}
 */
export function failCount(output) {
  const patterns = [
    /^\s*(?:ℹ|#)\s*fail\s+(\d+)\s*$/m, // node:test (spec / tap)
    /^\s*Tests:\s+(\d+)\s+failed/m, // Jest
    /^\s*Tests\s+(\d+)\s+failed/m, // Vitest
    /=+.*?\b(\d+)\s+failed\b/m, // pytest
  ];
  for (const re of patterns) {
    const m = re.exec(output);
    if (m) return Number(m[1]);
  }
  return null;
}
