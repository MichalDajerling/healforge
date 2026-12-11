import { test } from 'node:test';
import assert from 'node:assert/strict';
import { toSummary, listSummaries } from '../src/orders.js';

test('counts items in an order', () => {
  assert.equal(toSummary({ id: 1, items: [{}, {}] }).total, 2);
});

test('order without items has total 0', () => {
  assert.deepEqual(toSummary({ id: 2 }), { id: 2, total: 0 });
});

test('summarises a list of orders', () => {
  assert.equal(listSummaries([{ id: 3, items: [{}] }]).length, 1);
});
