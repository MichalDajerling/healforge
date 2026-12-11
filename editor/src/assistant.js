// Asystent w edytorze: rozmowa z Claude, który czyta projekt i proponuje zmiany.
// Pętla działa lokalnie (Messages API + własne narzędzia), bo narzędzia muszą czytać pliki z dysku użytkownika.
// Żadna zmiana nie trafia na dysk bez kliknięcia „Zastosuj” — narzędzie propose_edit tylko ją zgłasza.
import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import Anthropic from '@anthropic-ai/sdk';
import { z } from 'zod';
import * as ws from './workspace.js';

export const ASSISTANT_MODEL = 'claude-opus-5-5';
const MAX_STEPS = 25;          // ile razy w jednej odpowiedzi model może sięgnąć po narzędzia
const MAX_RESULT = 60_000;     // limit znaków wyniku jednego narzędzia
const MAX_TOKENS = 32_000;

// Pliki, których asystent nie czyta ani nie przeszukuje: ich treść poszłaby do Anthropic.
const SECRET = /(^|\/)(\.env(\..*)?|\.npmrc|\.pypirc|\.netrc|id_rsa[^/]*|id_ed25519[^/]*|[^/]*\.(pem|key|p12|pfx|keystore))$/i;
export const isSecretPath = (rel) => SECRET.test(rel.split(path.sep).join('/'));

const SYSTEM = [
  'You are the coding assistant built into Healforge, a desktop code editor. You are Claude, made by Anthropic.',
  'You help the user understand, debug and change the project that is open in the editor.',
  'Use the tools to look at the code before answering questions about it; do not guess file contents.',
  'You cannot write files or run commands. To change code, call propose_edit: the editor shows the user a diff and they decide whether to apply it.',
  'Keep each proposed edit small and self-contained; make several proposals for several places.',
  'Files with secrets (.env, private keys) are hidden from you on purpose. Do not ask the user to paste them.',
  'Reply in the language the user writes in (usually Polish). Be concise and concrete: point to files and line numbers.',
  'Some users dictate by voice; tolerate transcription mistakes and ask when a request is ambiguous.',
].join('\n');

const tool = (name, description, properties, required = []) => ({
  name,
  description,
  eager_input_streaming: true,
  input_schema: { type: 'object', properties, required, additionalProperties: false },
});

export const TOOLS = [
  tool('list_files', 'List files of the open project. Without `dir` returns all file paths (up to 2000); with `dir` lists one directory.', {
    dir: { type: 'string', description: 'Directory relative to the project root, e.g. "src"' },
  }),
  tool('read_file', 'Read a text file of the project. Lines are prefixed with their numbers. Use start_line/end_line for long files.', {
    path: { type: 'string', description: 'Path relative to the project root' },
    start_line: { type: 'integer', minimum: 1 },
    end_line: { type: 'integer', minimum: 1 },
  }, ['path']),
  tool('search', 'Search all project files for a plain-text string. Returns path:line: text for up to 100 matches.', {
    query: { type: 'string' },
    case_sensitive: { type: 'boolean' },
  }, ['query']),
  tool('propose_edit', 'Propose a change to one file. `search` must be copied verbatim from the file (no line-number prefixes) and occur exactly once; it is replaced with `replace`. To create a new file, pass an empty `search` and the whole content as `replace`. The user reviews a diff and applies it or not.', {
    path: { type: 'string' },
    search: { type: 'string' },
    replace: { type: 'string' },
    explanation: { type: 'string', description: 'One sentence for the user: what changes and why' },
  }, ['path', 'search', 'replace', 'explanation']),
];

const INPUTS = {
  list_files: z.object({ dir: z.string().optional() }),
  read_file: z.object({ path: z.string().min(1), start_line: z.number().int().positive().optional(), end_line: z.number().int().positive().optional() }),
  search: z.object({ query: z.string().min(1), case_sensitive: z.boolean().optional() }),
  propose_edit: z.object({ path: z.string().min(1), search: z.string(), replace: z.string(), explanation: z.string() }),
};

class ToolError extends Error {}

/** Ścieżka w projekcie także po rozwiązaniu dowiązań symbolicznych; pliki z sekretami odrzucone. */
async function safePath(root, rel) {
  const norm = rel.replace(/\\/g, '/').replace(/^\.\//, '');
  if (isSecretPath(norm)) throw new ToolError(`${norm}: plik z sekretami, asystent go nie czyta`);
  const abs = ws.inside(root, norm);
  const realRoot = await fs.realpath(root);
  let probe = abs;
  for (;;) { // najbliższy istniejący przodek (dla nowych plików)
    try { probe = await fs.realpath(probe); break; } catch { const up = path.dirname(probe); if (up === probe) break; probe = up; }
  }
  const r = path.relative(realRoot, probe);
  if (r.startsWith('..') || path.isAbsolute(r)) throw new ToolError(`${norm}: ścieżka prowadzi poza projekt`);
  return norm;
}

const clip = (s) => (s.length > MAX_RESULT ? `${s.slice(0, MAX_RESULT)}\n… (ucięto, użyj start_line/end_line)` : s);

/** Zastosowanie propozycji do tekstu; rzuca, gdy `search` nie występuje dokładnie raz. */
export function applyProposal(text, { search, replace }) {
  if (search === '') {
    if (text !== null) throw new ToolError('plik już istnieje — podaj fragment do zamiany');
    return replace;
  }
  if (text === null) throw new ToolError('plik nie istnieje');
  const first = text.indexOf(search);
  if (first === -1) throw new ToolError('fragment `search` nie występuje w pliku (skopiuj go dokładnie, bez numerów linii)');
  if (text.indexOf(search, first + 1) !== -1) throw new ToolError('fragment `search` występuje więcej niż raz — dodaj kontekst');
  return text.slice(0, first) + replace + text.slice(first + search.length);
}

async function readOrNull(root, rel) {
  try { return await ws.readFile(root, rel); } catch (e) { if (e.code === 'ENOENT') return null; throw e; }
}

export class AssistantSession {
  /** @param {{ getRoot: () => string, emit: (event: object) => void, client?: () => any }} io */
  constructor(io) {
    this.io = io;
    this.messages = [];
    this.proposals = new Map();
    this.controller = null;
  }

  get busy() { return this.controller !== null; }

  reset() {
    this.stop();
    this.messages = [];
    this.proposals.clear();
  }

  stop() { this.controller?.abort(); }

  async runTool(name, input) {
    const root = this.io.getRoot();
    if (name === 'list_files') {
      this.io.emit({ type: 'tool', name, label: `Przeglądam ${input.dir || 'pliki projektu'}` });
      if (input.dir) {
        const items = await ws.listDir(root, await safePath(root, input.dir));
        return items.map((i) => (i.dir ? `${i.path}/` : i.path)).join('\n') || '(pusty katalog)';
      }
      const all = (await ws.walk(root, 2001)).filter((p) => !isSecretPath(p));
      return all.slice(0, 2000).join('\n') + (all.length > 2000 ? '\n… (więcej plików, podaj dir)' : '');
    }
    if (name === 'read_file') {
      const rel = await safePath(root, input.path);
      const lines = (await ws.readFile(root, rel)).split(/\r?\n/);
      const from = Math.max(1, input.start_line ?? 1);
      const to = Math.min(lines.length, input.end_line ?? lines.length);
      this.io.emit({ type: 'tool', name, label: `Czytam ${rel}${input.start_line ? `:${from}-${to}` : ''}` });
      const body = lines.slice(from - 1, to).map((l, i) => `${String(from + i).padStart(5)} | ${l}`).join('\n');
      return clip(`${rel} (linie ${from}-${to} z ${lines.length})\n${body}`);
    }
    if (name === 'search') {
      this.io.emit({ type: 'tool', name, label: `Szukam „${input.query}”` });
      const hits = (await ws.search(root, input.query, { max: 100, caseSensitive: !!input.case_sensitive }))
        .filter((h) => !isSecretPath(h.path));
      return hits.length ? clip(hits.map((h) => `${h.path}:${h.line}: ${h.text}`).join('\n')) : 'Brak wyników.';
    }
    if (name === 'propose_edit') {
      const rel = await safePath(root, input.path);
      const before = await readOrNull(root, rel);
      const after = applyProposal(before, input);
      const id = crypto.randomBytes(4).toString('hex');
      const proposal = { id, path: rel, search: input.search, replace: input.replace, explanation: input.explanation, before: before ?? '', after, isNew: before === null };
      this.proposals.set(id, proposal);
      this.io.emit({ type: 'proposal', proposal });
      return `Zmiana ${id} pokazana użytkownikowi jako różnica. NIE jest zapisana — użytkownik sam zdecyduje.`;
    }
    throw new ToolError(`nieznane narzędzie ${name}`);
  }

  /** Zapisuje zaakceptowaną propozycję. Czyta plik ponownie, bo mógł się zmienić od czasu propozycji. */
  async apply(id) {
    const p = this.proposals.get(id);
    if (!p) throw new Error('Ta propozycja już wygasła');
    const root = this.io.getRoot();
    const rel = await safePath(root, p.path);
    const current = await readOrNull(root, rel);
    let next;
    try { next = applyProposal(current, p); } catch (e) { throw new Error(`Plik zmienił się od propozycji: ${e.message}`); }
    await ws.writeFile(root, rel, next);
    p.applied = true;
    return { path: rel };
  }

  /**
   * Jedna wypowiedź użytkownika → strumień zdarzeń do okna aż do końca odpowiedzi.
   * @param {string} text  @param {string} context  opis otwartego pliku/zaznaczenia  @param {string|undefined} apiKey
   */
  async send(text, context, apiKey) {
    if (this.busy) throw new Error('Asystent jeszcze odpowiada');
    const emit = this.io.emit;
    const mark = this.messages.length;
    const controller = new AbortController();
    this.controller = controller;
    this.messages.push({ role: 'user', content: context ? [{ type: 'text', text: context }, { type: 'text', text }] : text });

    let retries = 0;
    try {
      // io.client: podstawiany w testach, żeby sprawdzić pętlę bez płatnych zapytań.
      const client = this.io.client ? this.io.client() : apiKey ? new Anthropic({ apiKey }) : new Anthropic();
      for (let step = 0; step < MAX_STEPS; step++) {
        const stream = client.beta.messages.stream({
          model: ASSISTANT_MODEL,
          max_tokens: MAX_TOKENS,
          system: SYSTEM,
          tools: TOOLS,
          thinking: { type: 'adaptive', display: 'summarized' },
          output_config: { effort: 'high' },
          cache_control: { type: 'ephemeral' },
          // Gdy filtr bezpieczeństwa odrzuci prośbę, API samo ponawia ją na modelu zapasowym.
          betas: ['server-side-fallback-2026-07-01'],
          fallbacks: 'default',
          messages: this.messages,
        }, { signal: controller.signal });
        stream.on('text', (delta) => emit({ type: 'text', delta }));
        stream.on('thinking', (delta) => emit({ type: 'thinking', delta }));

        let msg;
        try {
          msg = await stream.finalMessage();
          retries = 0;
        } catch (err) {
          // Zerwane połączenie albo nieczytelne wejście narzędzia: ponów turę (najwyżej 2 razy). Błędy API dalej.
          if (controller.signal.aborted || err instanceof Anthropic.APIError || retries++ >= 2) throw err;
          emit({ type: 'notice', text: 'Połączenie przerwane, ponawiam…' });
          continue;
        }

        if (msg.stop_reason === 'refusal') {
          this.messages.length = mark;
          emit({ type: 'refusal', category: msg.stop_details?.category ?? null });
          return;
        }
        if (msg.stop_reason === 'pause_turn') { this.messages.push({ role: 'assistant', content: msg.content }); continue; }

        const calls = msg.content.filter((b) => b.type === 'tool_use');
        if (calls.length === 0) {
          this.messages.push({ role: 'assistant', content: msg.content });
          emit({ type: 'done', stop: msg.stop_reason });
          return;
        }
        if (msg.stop_reason === 'max_tokens') throw new Error('Odpowiedź za długa — poproś o mniejszy krok');

        this.messages.push({ role: 'assistant', content: msg.content });
        const results = [];
        for (const call of calls) {
          const parsed = INPUTS[call.name]?.safeParse(call.input);
          if (!parsed?.success) {
            results.push({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: JSON.stringify({ INVALID_JSON: JSON.stringify(call.input) }) });
            continue;
          }
          try {
            results.push({ type: 'tool_result', tool_use_id: call.id, content: await this.runTool(call.name, parsed.data) });
          } catch (err) {
            results.push({ type: 'tool_result', tool_use_id: call.id, is_error: true, content: err.message });
          }
        }
        this.messages.push({ role: 'user', content: results });
        emit({ type: 'step' });
      }
      emit({ type: 'notice', text: 'Zatrzymałem się po wielu krokach — napisz „dalej”, żebym kontynuował.' });
      emit({ type: 'done', stop: 'max_steps' });
    } catch (err) {
      // Historia bez urwanej tury: następne pytanie zaczyna od spójnego stanu.
      this.messages.length = mark;
      if (controller.signal.aborted) { emit({ type: 'done', stop: 'aborted' }); return; }
      emit({ type: 'error', kind: errorKind(err), message: err.message });
    } finally {
      this.controller = null;
    }
  }
}

function errorKind(err) {
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return 'auth';
  if (err instanceof Anthropic.RateLimitError) return 'rate';
  if (err instanceof Anthropic.APIConnectionError) return 'network';
  if (err instanceof Anthropic.APIError) return 'api';
  // SDK rzuca zwykły Error przed wysłaniem żądania, gdy nie znajdzie żadnego klucza.
  if (/authentication method|api key/i.test(String(err?.message))) return 'auth';
  return 'other';
}
