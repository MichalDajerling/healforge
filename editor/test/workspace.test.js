import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import * as ws from '../src/workspace.js';
import { detectTestCommand } from '../src/project.js';

async function tmp() {
  const d = await fs.mkdtemp(path.join(os.tmpdir(), 'ff-ws-'));
  await fs.mkdir(path.join(d, 'src'));
  await fs.mkdir(path.join(d, 'node_modules', 'x'), { recursive: true });
  await fs.writeFile(path.join(d, 'src', 'a.js'), 'const Alpha = 1;\nexport default Alpha;\n');
  await fs.writeFile(path.join(d, 'node_modules', 'x', 'i.js'), 'Alpha');
  await fs.writeFile(path.join(d, 'bin.dat'), Buffer.from([1, 0, 2]));
  return d;
}

test('ścieżki poza projektem są blokowane', async () => {
  const d = await tmp();
  assert.throws(() => ws.inside(d, '../x'), ws.WorkspaceError);
  assert.throws(() => ws.inside(d, path.resolve(d, '..', 'x')), ws.WorkspaceError);
  await assert.rejects(ws.readFile(d, '../../etc/passwd'), ws.WorkspaceError);
  await assert.rejects(ws.writeFile(d, '../evil.txt', 'x'), ws.WorkspaceError);
});

test('lista plików pomija node_modules, katalogi najpierw', async () => {
  const d = await tmp();
  const top = await ws.listDir(d);
  assert.deepEqual(top.map((e) => e.name), ['src', 'bin.dat']);
  assert.deepEqual(await ws.walk(d), ['src/a.js', 'bin.dat']);
});

test('wyszukiwanie z numerami linii, bez plików binarnych i node_modules', async () => {
  const d = await tmp();
  const hits = await ws.search(d, 'alpha');
  assert.equal(hits.length, 2);
  assert.deepEqual(hits[0], { path: 'src/a.js', line: 1, col: 7, text: 'const Alpha = 1;' });
  assert.equal((await ws.search(d, 'alpha', { caseSensitive: true })).length, 0);
});

test('zapis i odczyt, plik binarny odrzucony', async () => {
  const d = await tmp();
  await ws.writeFile(d, 'new/dir/b.txt', 'zażółć');
  assert.equal(await ws.readFile(d, 'new/dir/b.txt'), 'zażółć');
  await assert.rejects(ws.readFile(d, 'bin.dat'), /binarny/);
});

test('wykrywanie komendy testów', async () => {
  const d = await tmp();
  assert.equal(await detectTestCommand(d), '');
  await fs.writeFile(path.join(d, 'package.json'), JSON.stringify({ scripts: { test: 'node --test' } }));
  assert.equal(await detectTestCommand(d), 'npm test');
  assert.equal(ws.languageOf('a/b.tsx'), 'typescript');
});
