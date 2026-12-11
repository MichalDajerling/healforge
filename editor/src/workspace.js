// Operacje na plikach projektu. Każda ścieżka jest sprawdzana: nie da się wyjść poza otwarty katalog.
import fs from 'node:fs/promises';
import path from 'node:path';

export const IGNORED = new Set(['node_modules', '.git', '.forge', '.venv', 'venv', '__pycache__', 'dist', 'build', '.next', '.wrangler', '.cache']);
const MAX_FILE = 5 * 1024 * 1024;

export class WorkspaceError extends Error {}

/** @param {string} root @param {string} rel */
export function inside(root, rel) {
  const abs = path.resolve(root, rel);
  const r = path.relative(root, abs);
  if (r.startsWith('..') || path.isAbsolute(r)) throw new WorkspaceError(`Ścieżka poza projektem: ${rel}`);
  return abs;
}

const toPosix = (p) => p.split(path.sep).join('/');

/** Lista katalogu (jeden poziom), katalogi najpierw. */
export async function listDir(root, rel = '') {
  const dir = inside(root, rel);
  const entries = await fs.readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => !IGNORED.has(e.name) && !(e.isDirectory() && e.name.startsWith('.')))
    .map((e) => ({ name: e.name, path: toPosix(path.join(rel, e.name)), dir: e.isDirectory() }))
    .sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name) : a.dir ? -1 : 1));
}

export async function readFile(root, rel) {
  const abs = inside(root, rel);
  const st = await fs.stat(abs);
  if (st.size > MAX_FILE) throw new WorkspaceError(`Plik za duży do edycji (${Math.round(st.size / 1024)} KB)`);
  const buf = await fs.readFile(abs);
  if (buf.subarray(0, 8000).includes(0)) throw new WorkspaceError('Plik binarny — nie otwieram w edytorze');
  return buf.toString('utf8');
}

export async function writeFile(root, rel, text) {
  const abs = inside(root, rel);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, text, 'utf8');
}

/** Wszystkie pliki projektu (do szybkiego otwierania i wyszukiwania). */
export async function walk(root, limit = 20000) {
  const out = [];
  async function go(rel) {
    if (out.length >= limit) return;
    let items;
    try { items = await listDir(root, rel); } catch { return; }
    for (const it of items) {
      if (out.length >= limit) return;
      if (it.dir) await go(it.path);
      else out.push(it.path);
    }
  }
  await go('');
  return out;
}

/** Wyszukiwanie tekstu w projekcie. Zwraca do `max` trafień z numerem linii. */
export async function search(root, query, { max = 500, caseSensitive = false } = {}) {
  if (!query) return [];
  const needle = caseSensitive ? query : query.toLowerCase();
  const hits = [];
  for (const rel of await walk(root)) {
    if (hits.length >= max) break;
    let text;
    try { text = await readFile(root, rel); } catch { continue; }
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length && hits.length < max; i++) {
      const hay = caseSensitive ? lines[i] : lines[i].toLowerCase();
      const col = hay.indexOf(needle);
      if (col !== -1) hits.push({ path: rel, line: i + 1, col: col + 1, text: lines[i].trim().slice(0, 200) });
    }
  }
  return hits;
}

/** Język Monaco na podstawie rozszerzenia. */
export function languageOf(rel) {
  const ext = path.extname(rel).toLowerCase();
  return ({
    '.js': 'javascript', '.mjs': 'javascript', '.cjs': 'javascript', '.jsx': 'javascript',
    '.ts': 'typescript', '.tsx': 'typescript', '.json': 'json', '.md': 'markdown',
    '.html': 'html', '.css': 'css', '.scss': 'scss', '.py': 'python', '.go': 'go', '.rs': 'rust',
    '.java': 'java', '.cs': 'csharp', '.php': 'php', '.rb': 'ruby', '.sh': 'shell', '.yml': 'yaml',
    '.yaml': 'yaml', '.toml': 'ini', '.sql': 'sql', '.xml': 'xml', '.svg': 'xml', '.c': 'c', '.cpp': 'cpp', '.h': 'cpp',
  })[ext] || 'plaintext';
}
