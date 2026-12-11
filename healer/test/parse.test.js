import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseErrors, failCount } from '../src/parse.js';

const root = path.resolve('/proj');
const url = (rel) => pathToFileURL(path.join(root, rel)).href;

test('node:test — TypeError z ramką file:// wskazującą plik projektu', () => {
  const out = [
    '✖ order without items has total 0 (0.8ms)',
    "  TypeError: Cannot read properties of undefined (reading 'length')",
    `      at toSummary (${url('src/orders.js')}:2:29)`,
    `      at TestContext.<anonymous> (${url('test/orders.test.js')}:10:20)`,
    '      at Test.runInAsyncScope (node:async_hooks:228:14)',
    'ℹ fail 1',
  ].join('\n');
  const [ev] = parseErrors(out, root);
  assert.equal(ev.kind, 'TypeError');
  assert.equal(ev.file, 'src/orders.js');
  assert.equal(ev.line, 2);
  assert.equal(ev.column, 29);
  assert.equal(failCount(out), 1);
});

test('ramki z node_modules i node:internal są pomijane', () => {
  const out = [
    'TypeError: x is not a function',
    `    at lib (${url('node_modules/lib/index.js')}:1:1)`,
    `    at main (${path.join(root, 'src', 'main.js')}:7:3)`,
  ].join('\n');
  const [ev] = parseErrors(out, root);
  assert.equal(ev.file, 'src/main.js');
  assert.equal(ev.line, 7);
});

test('TypeScript — oba formaty kompilatora', () => {
  const out = [
    "src/a.ts(12,5): error TS2345: Argument of type 'string' is not assignable to parameter of type 'number'.",
    'src/b.ts:3:1 - error TS2304: Cannot find name \'foo\'.',
  ].join('\n');
  const evs = parseErrors(out, root);
  assert.deepEqual(evs.map((e) => [e.kind, e.file, e.line]), [['TS2345', 'src/a.ts', 12], ['TS2304', 'src/b.ts', 3]]);
});

test('Python — ostatnia ramka w projekcie', () => {
  const out = [
    'Traceback (most recent call last):',
    `  File "${path.join(root, 'app', 'main.py')}", line 5, in <module>`,
    `  File "${path.join(root, 'app', 'report.py')}", line 12, in build`,
    "AttributeError: 'NoneType' object has no attribute 'rows'",
  ].join('\n');
  const [ev] = parseErrors(out, root);
  assert.equal(ev.kind, 'AttributeError');
  assert.equal(ev.file, 'app/report.py');
  assert.equal(ev.line, 12);
});

test('duplikaty są grupowane', () => {
  const block = `TypeError: boom\n    at f (${url('src/x.js')}:1:1)\n`;
  const evs = parseErrors(block + '\n' + block, root);
  assert.equal(evs.length, 1);
  assert.equal(evs[0].count, 2);
});

test('failCount: Jest, Vitest, pytest, brak danych', () => {
  assert.equal(failCount('Tests:       2 failed, 10 passed, 12 total'), 2);
  assert.equal(failCount(' Tests  3 failed | 4 passed (7)'), 3);
  assert.equal(failCount('==== 1 failed, 5 passed in 0.12s ===='), 1);
  assert.equal(failCount('nothing here'), null);
});
