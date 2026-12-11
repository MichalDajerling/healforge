import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const cli = path.join(here, '..', 'bin', 'healer.js');
const example = path.join(here, '..', 'examples', 'shop');

async function copyExample() {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'healer-e2e-'));
  await fs.cp(example, dir, { recursive: true });
  return dir;
}

function healer(args, lang = 'pl') {
  const r = spawnSync(process.execPath, [cli, ...args], { encoding: 'utf8', env: { ...process.env, HEALER_LANG: lang } });
  return { code: r.status, out: r.stdout + r.stderr };
}

test('run → zweryfikowana poprawka; projekt nietknięty do czasu apply; undo przywraca', async () => {
  const dir = await copyExample();
  await fs.writeFile(path.join(dir, '.env'), 'DEMO=1');
  const original = await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8');

  const run = healer(['run', '--cmd', 'npm test', '--cwd', dir, '--provider', 'rules', '--json']);
  assert.equal(run.code, 0, run.out);
  const report = JSON.parse(run.out);
  assert.equal(report.status, 'verified');
  assert.equal(report.before.failCount, 1);
  assert.equal(report.after.failCount, 0);
  assert.deepEqual(report.sandbox.removedSecrets, ['.env']);
  assert.equal(await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8'), original, 'bez apply kod nie zmienia się');

  assert.equal(healer(['apply', report.id, '--cwd', dir]).code, 0);
  assert.match(await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8'), /order\.items\?\.length \?\? 0/);
  assert.equal(healer(['apply', report.id, '--cwd', dir]).code, 1, 'drugie apply odrzucone');

  assert.equal(healer(['undo', report.id, '--cwd', dir]).code, 0);
  assert.equal(await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8'), original);
});

test('zielone testy → kod 0 i brak raportu', async () => {
  const dir = await copyExample();
  await fs.writeFile(path.join(dir, 'src/orders.js'), (await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8')).replace('order.items.length', '(order.items ?? []).length'));
  const r = healer(['run', '--cmd', 'npm test', '--cwd', dir, '--provider', 'rules']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /nie ma czego naprawiać/);
});

test('błąd bez reguły → unresolved, kod 2, kod projektu nietknięty, apply odmawia', async () => {
  const dir = await copyExample();
  const testFile = path.join(dir, 'test/orders.test.js');
  await fs.writeFile(testFile, "import { test } from 'node:test';\nimport assert from 'node:assert/strict';\ntest('math', () => { assert.equal(1 + 1, 3); });\n");
  const before = await fs.readFile(testFile, 'utf8');
  const r = healer(['run', '--cmd', 'npm test', '--cwd', dir, '--provider', 'rules', '--json']);
  assert.equal(r.code, 2, r.out);
  const report = JSON.parse(r.out);
  assert.equal(report.status, 'unresolved');
  assert.equal(await fs.readFile(testFile, 'utf8'), before);
  assert.equal(healer(['apply', report.id, '--cwd', dir]).code, 1);
});

test('provider claude bez pakietów lub poświadczeń → czytelny komunikat, kod projektu nietknięty', async (t) => {
  if (process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN) return t.skip('poświadczenia dostępne — test wykonałby płatne wywołanie');
  const dir = await copyExample();
  const original = await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8');
  const r = healer(['run', '--cmd', 'npm test', '--cwd', dir, '--provider', 'claude']);
  assert.ok(r.code === 1 || r.code === 2, r.out); // 1: brak pakietów, 2: brak poświadczeń
  assert.match(r.out, /@anthropic-ai\/sdk|Brak poświadczeń Claude \(ant auth login lub ANTHROPIC_API_KEY\)\./);
  assert.equal(await fs.readFile(path.join(dir, 'src/orders.js'), 'utf8'), original);
});

test('błędne argumenty → kod 1 z pomocą', () => {
  assert.equal(healer(['run']).code, 1);
  assert.equal(healer(['run', '--cmd', 'x', '--provider', 'gpt']).code, 1);
  assert.equal(healer(['nope']).code, 1);
});

test('--lang en → komunikaty po angielsku, także z HEALER_LANG=pl', async () => {
  const dir = await copyExample();
  const r = healer(['run', '--cmd', 'npm test', '--cwd', dir, '--provider', 'rules', '--lang', 'en']);
  assert.equal(r.code, 0, r.out);
  assert.match(r.out, /VERIFIED fix/);
  assert.match(r.out, /Added optional chaining with a default of 0/);
  assert.doesNotMatch(r.out, /ZWERYFIKOWANA/);
  const help = healer(['--help'], 'en');
  assert.match(help.out, /Usage:/);
  assert.equal(healer(['--lang', 'de']).code, 1);
});
