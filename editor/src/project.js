import fs from 'node:fs/promises';
import path from 'node:path';

/** Zgaduje komendę testów projektu. Zwraca '' gdy nie wie. */
export async function detectTestCommand(root) {
  const has = async (f) => fs.access(path.join(root, f)).then(() => true, () => false);
  try {
    const pkg = JSON.parse(await fs.readFile(path.join(root, 'package.json'), 'utf8'));
    if (pkg.scripts?.test && !/no test specified/.test(pkg.scripts.test)) return 'npm test';
  } catch { /* brak package.json */ }
  if (await has('pyproject.toml') || await has('pytest.ini') || await has('setup.py')) return 'pytest';
  if (await has('go.mod')) return 'go test ./...';
  if (await has('Cargo.toml')) return 'cargo test';
  if (await has('tsconfig.json')) return 'npx tsc --noEmit';
  return '';
}
