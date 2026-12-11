import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const SKIP_DIRS = new Set(['node_modules', '.git', '.forge', '.venv', 'venv', '__pycache__', '.next', 'dist', 'coverage']);
const SECRET_FILE = /^(\.env(\..+)?|.+\.pem|.+\.key|id_rsa.*|id_ed25519.*|.+\.p12|.+\.pfx|\.npmrc|\.pypirc|credentials(\.json)?)$/i;
const KEEP_FILE = /^\.env\.(example|sample|template)$/i;

/** @param {string} name */
export function isSecretFile(name) {
  return SECRET_FILE.test(name) && !KEEP_FILE.test(name);
}

async function copyTree(src, dst, root, removed) {
  await fs.mkdir(dst, { recursive: true });
  for (const entry of await fs.readdir(src, { withFileTypes: true })) {
    const from = path.join(src, entry.name);
    const to = path.join(dst, entry.name);
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      await copyTree(from, to, root, removed);
    } else if (entry.isFile()) {
      if (isSecretFile(entry.name)) {
        removed.push(path.relative(root, from).split(path.sep).join('/'));
        continue;
      }
      await fs.copyFile(from, to);
    }
  }
}

/**
 * Tworzy izolowaną kopię projektu bez sekretów; node_modules jest dowiązane, nie kopiowane.
 * @param {string} root
 */
export async function createSandbox(root) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'healer-'));
  /** @type {string[]} */
  const removed = [];
  await copyTree(root, dir, root, removed);

  const nmSource = path.join(root, 'node_modules');
  const nmLink = path.join(dir, 'node_modules');
  let linked = false;
  if (existsSync(nmSource)) {
    await fs.symlink(nmSource, nmLink, 'junction');
    linked = true;
  }

  const cleanup = async () => {
    // Najpierw zdejmij dowiązanie, żeby rekurencyjne usuwanie nigdy nie weszło do prawdziwego node_modules.
    if (linked) {
      try { await fs.unlink(nmLink); } catch { await fs.rmdir(nmLink); }
    }
    await fs.rm(dir, { recursive: true, force: true });
  };

  return { dir, removed, cleanup };
}
