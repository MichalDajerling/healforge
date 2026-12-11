// Pętla asystenta sprawdzana na sztucznym kliencie: zero zapytań do API, zero kosztów.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { AssistantSession, applyProposal, isSecretPath, TOOLS } from '../src/assistant.js';

async function project() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'hf-ai-'));
  await fs.mkdir(path.join(root, 'src'));
  await fs.writeFile(path.join(root, 'src', 'orders.js'), 'export const total = (o) => o.items.length;\n');
  await fs.writeFile(path.join(root, '.env'), 'SECRET=hunter2\n');
  return root;
}

/** Klient odgrywający kolejne odpowiedzi modelu; zapisuje, co dostał. */
function fakeClient(turns, seen) {
  return () => ({
    beta: {
      messages: {
        stream(params) {
          seen.push(structuredClone(params));
          const msg = turns.shift();
          const handlers = {};
          return {
            on(ev, fn) { (handlers[ev] ||= []).push(fn); return this; },
            async finalMessage() {
              for (const b of msg.content) if (b.type === 'text') (handlers.text || []).forEach((f) => f(b.text));
              return msg;
            },
          };
        },
      },
    },
  });
}

test('sekrety i ścieżki: .env i klucze są niewidoczne', () => {
  assert.ok(isSecretPath('.env'));
  assert.ok(isSecretPath('config/.env.production'));
  assert.ok(isSecretPath('keys/server.pem'));
  assert.ok(!isSecretPath('src/env.js'));
  assert.ok(TOOLS.every((t) => t.eager_input_streaming && t.input_schema.additionalProperties === false));
});

test('applyProposal: dokładnie jedno wystąpienie, nowy plik tylko gdy nie istnieje', () => {
  assert.equal(applyProposal('a b a', { search: 'b', replace: 'c' }), 'a c a');
  assert.throws(() => applyProposal('a b a', { search: 'a', replace: 'x' }), /więcej niż raz/);
  assert.throws(() => applyProposal('abc', { search: 'zzz', replace: 'x' }), /nie występuje/);
  assert.equal(applyProposal(null, { search: '', replace: 'new' }), 'new');
  assert.throws(() => applyProposal('old', { search: '', replace: 'new' }), /już istnieje/);
});

test('pętla: czyta plik, proponuje zmianę, nic nie zapisuje do czasu zgody, potem zapisuje', async () => {
  const root = await project();
  const events = [];
  const seen = [];
  const turns = [
    { stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: 't1', name: 'read_file', input: { path: 'src/orders.js' } },
      { type: 'tool_use', id: 't2', name: 'read_file', input: { path: '.env' } },
      { type: 'tool_use', id: 't3', name: 'read_file', input: { path: '../poza.txt' } },
    ] },
    { stop_reason: 'tool_use', content: [
      { type: 'text', text: 'Brakuje zabezpieczenia.' },
      { type: 'tool_use', id: 't4', name: 'propose_edit', input: { path: 'src/orders.js', search: 'o.items.length', replace: 'o.items?.length ?? 0', explanation: 'items może nie istnieć' } },
    ] },
    { stop_reason: 'end_turn', content: [{ type: 'text', text: 'Gotowe — zobacz propozycję.' }] },
  ];
  const s = new AssistantSession({ getRoot: () => root, emit: (e) => events.push(e), client: fakeClient(turns, seen) });
  await s.send('Napraw orders', '[Kontekst] src/orders.js');

  // Parametry zgodne z założeniami: model, adaptacyjne myślenie, jawny effort, fallback, cache.
  const p = seen[0];
  assert.equal(p.model, 'claude-opus-5-5');
  assert.deepEqual(p.thinking, { type: 'adaptive', display: 'summarized' });
  assert.equal(p.output_config.effort, 'high');
  assert.equal(p.fallbacks, 'default');
  assert.deepEqual(p.betas, ['server-side-fallback-2026-07-01']);
  assert.deepEqual(p.cache_control, { type: 'ephemeral' });

  // Wyniki narzędzi wysłane w drugim zapytaniu.
  const results = seen[1].messages.at(-1).content;
  assert.match(results[0].content, /1 \| export const total/);
  assert.equal(results[1].is_error, true);
  assert.match(results[1].content, /sekretami/);
  assert.ok(!JSON.stringify(seen).includes('hunter2'), 'treść .env nie może trafić do modelu');
  assert.equal(results[2].is_error, true);

  const proposal = events.find((e) => e.type === 'proposal').proposal;
  assert.equal(proposal.after, 'export const total = (o) => o.items?.length ?? 0;\n');
  assert.equal(await fs.readFile(path.join(root, 'src/orders.js'), 'utf8'), 'export const total = (o) => o.items.length;\n', 'bez zgody plik nietknięty');
  assert.equal(events.at(-1).type, 'done');
  assert.equal(s.messages.length, 6); // user, asystent, wyniki, asystent, wyniki, asystent

  await s.apply(proposal.id);
  assert.match(await fs.readFile(path.join(root, 'src/orders.js'), 'utf8'), /items\?\.length \?\? 0/);
  await assert.rejects(s.apply(proposal.id), /zmienił się/); // drugi raz nie pasuje
});

test('odmowa i błąd: historia wraca do spójnego stanu', async () => {
  const root = await project();
  const events = [];
  const turns = [{ stop_reason: 'refusal', stop_details: { category: 'cyber' }, content: [] }];
  const s = new AssistantSession({ getRoot: () => root, emit: (e) => events.push(e), client: fakeClient(turns, []) });
  await s.send('coś', '');
  assert.equal(events.at(-1).type, 'refusal');
  assert.equal(s.messages.length, 0);
  assert.equal(s.busy, false);

  const broken = new AssistantSession({ getRoot: () => root, emit: (e) => events.push(e), client: () => { throw new Error('Could not resolve authentication method'); } });
  await broken.send('hej', '');
  assert.deepEqual([events.at(-1).type, events.at(-1).kind], ['error', 'auth']);
  assert.equal(broken.messages.length, 0);
});
