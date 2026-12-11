import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSandbox, isSecretFile } from '../src/sandbox.js';
import { applyEdits, revertChanges, resolveInside, PatchError } from '../src/patch.js';
import { safeEnv } from '../src/runner.js';
import { rulesProvider } from '../src/providers/rules.js';

async function tmpProject(files) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'healer-test-'));
  for (const [rel, content] of Object.entries(files)) {
    await fs.mkdir(path.dirname(path.join(dir, rel)), { recursive: true });
    await fs.writeFile(path.join(dir, rel), content);
  }
  return dir;
}

test('sandbox pomija sekrety, .git i zachowuje .env.example', async () => {
  const root = await tmpProject({
    'src/a.js': 'x', '.env': 'S=1', '.env.local': 'S=2', '.env.example': 'S=', 'certs/server.key': 'k', '.git/config': 'g',
  });
  const sb = await createSandbox(root);
  try {
    assert.ok(existsSync(path.join(sb.dir, 'src/a.js')));
    assert.ok(existsSync(path.join(sb.dir, '.env.example')));
    for (const f of ['.env', '.env.local', 'certs/server.key', '.git/config']) assert.ok(!existsSync(path.join(sb.dir, f)), f);
    assert.deepEqual(sb.removed.sort(), ['.env', '.env.local', 'certs/server.key']);
  } finally {
    await sb.cleanup();
  }
  assert.ok(!existsSync(sb.dir));
  assert.ok(existsSync(path.join(root, '.env')), 'projekt użytkownika nietknięty');
});

test('sprzątanie sandboxa NIE usuwa prawdziwego node_modules', async () => {
  const root = await tmpProject({ 'index.js': '', 'node_modules/dep/index.js': 'module.exports = 1' });
  const sb = await createSandbox(root);
  assert.ok(existsSync(path.join(sb.dir, 'node_modules/dep/index.js')), 'node_modules dostępne w kopii');
  await sb.cleanup();
  assert.ok(existsSync(path.join(root, 'node_modules/dep/index.js')));
});

test('isSecretFile', () => {
  for (const f of ['.env', '.env.production', 'id_rsa', 'a.pem', '.npmrc']) assert.ok(isSecretFile(f), f);
  for (const f of ['.env.example', 'env.js', 'keyboard.js', 'README.md']) assert.ok(!isSecretFile(f), f);
});

test('safeEnv usuwa zmienne z sekretami', () => {
  const env = safeEnv({ PATH: '/bin', ANTHROPIC_API_KEY: 'x', GITHUB_TOKEN: 'y', DB_PASSWORD: 'z', HOME: '/h' });
  assert.equal(env.PATH, '/bin');
  assert.equal(env.HOME, '/h');
  for (const k of ['ANTHROPIC_API_KEY', 'GITHUB_TOKEN', 'DB_PASSWORD']) assert.equal(env[k], undefined);
});

test('applyEdits: zamiana, CRLF, cofnięcie', async () => {
  const root = await tmpProject({ 'a.js': 'const a = 1;\r\nconst b = 2;\r\n' });
  const changes = await applyEdits(root, [{ file: 'a.js', search: 'const a = 1;\nconst b = 2;', replace: 'const a = 10;\nconst b = 2;' }]);
  assert.equal(await fs.readFile(path.join(root, 'a.js'), 'utf8'), 'const a = 10;\r\nconst b = 2;\r\n');
  await revertChanges(root, changes);
  assert.equal(await fs.readFile(path.join(root, 'a.js'), 'utf8'), 'const a = 1;\r\nconst b = 2;\r\n');
});

test('applyEdits odrzuca niejednoznaczny lub brakujący fragment', async () => {
  const root = await tmpProject({ 'a.js': 'x();\nx();\n' });
  await assert.rejects(applyEdits(root, [{ file: 'a.js', search: 'x();', replace: 'y();' }]), PatchError);
  await assert.rejects(applyEdits(root, [{ file: 'a.js', search: 'zzz', replace: 'y' }]), PatchError);
});

test('resolveInside blokuje wyjście poza projekt', () => {
  assert.throws(() => resolveInside('/proj', '../etc/passwd'), PatchError);
  assert.throws(() => resolveInside('/proj', '/etc/passwd'), PatchError);
});

test('reguły: opcjonalne łańcuchowanie i callback', async () => {
  const root = await tmpProject({
    'a.js': 'function f(o) {\n  return o.user.name;\n}\n',
    'b.js': 'function g(opts) {\n  opts.onDone(1);\n}\n',
    'c.js': 'const n = list.length;\n',
  });
  const p1 = await rulesProvider.propose({ root, attempt: 1, event: { kind: 'TypeError', message: "Cannot read properties of undefined (reading 'name')", file: 'a.js', line: 2 } });
  assert.equal(p1.edits[0].replace, '  return o.user?.name;');
  const p2 = await rulesProvider.propose({ root, attempt: 1, event: { kind: 'TypeError', message: 'opts.onDone is not a function', file: 'b.js', line: 2 } });
  assert.equal(p2.edits[0].replace, '  opts.onDone?.(1);');
  const p3 = await rulesProvider.propose({ root, attempt: 1, event: { kind: 'TypeError', message: "Cannot read properties of undefined (reading 'length')", file: 'c.js', line: 1 } });
  assert.equal(p3.edits[0].replace, 'const n = list?.length ?? 0;');
  const none = await rulesProvider.propose({ root, attempt: 2, event: { kind: 'TypeError', message: "Cannot read properties of undefined (reading 'name')", file: 'a.js', line: 2 } });
  assert.equal(none, null, 'reguły proponują tylko w pierwszej próbie');
});
