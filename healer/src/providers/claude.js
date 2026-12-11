import fs from 'node:fs/promises';
import { resolveInside } from '../patch.js';
import { m } from '../i18n.js';

export const CLAUDE_MODEL = 'claude-opus-5-5';

export class ProviderSetupError extends Error {}

const SYSTEM = [
  'You fix one failing error in a software project.',
  'You receive the error, the failing command output and the relevant source file with line numbers.',
  'Return the smallest change that makes the error go away without breaking other behaviour.',
  'Each edit replaces an exact `search` string (copied verbatim from the file, unique in that file, without line-number prefixes) with `replace`.',
  'Never touch tests to make them pass unless the test itself is clearly wrong; explain that in the diagnosis if so.',
  `Write the diagnosis in ${m.diagnosisLanguage}, one or two sentences.`,
].join(' ');

function numbered(text) {
  return text.split(/\r?\n/).map((l, i) => `${String(i + 1).padStart(4)} | ${l}`).join('\n');
}

/**
 * Tworzy dostawcę Claude. Rzuca ProviderSetupError, gdy brakuje pakietów.
 * Brak poświadczeń wychodzi dopiero przy pierwszym wywołaniu (AuthenticationError).
 */
/**
 * @param {{ apiKey?: string, sdk?: { Anthropic: any, z: any, zodOutputFormat: any } }} [opts]
 *   apiKey — klucz z edytora (bez niego SDK szuka poświadczeń w środowisku);
 *   sdk — pakiety podane przez program osadzający (edytor ma własną kopię SDK).
 */
export async function createClaudeProvider({ apiKey, sdk } = {}) {
  let Anthropic, z, zodOutputFormat;
  if (sdk) ({ Anthropic, z, zodOutputFormat } = sdk);
  else {
    try {
      ({ default: Anthropic } = await import('@anthropic-ai/sdk'));
      ({ z } = await import('zod'));
      ({ zodOutputFormat } = await import('@anthropic-ai/sdk/helpers/zod'));
    } catch {
      throw new ProviderSetupError(m.claudeSetup);
    }
  }

  const client = apiKey ? new Anthropic({ apiKey }) : new Anthropic();
  const FixSchema = z.object({
    diagnosis: z.string(),
    edits: z.array(z.object({ file: z.string(), search: z.string(), replace: z.string() })),
  });

  return {
    name: 'claude',
    Anthropic,
    /**
     * @param {{ event: import('../parse.js').ErrorEvent, root: string, output: string, attempt: number, previous?: { rationale?: string, failure: string }[] }} ctx
     */
    async propose({ event, root, output, attempt, previous = [] }) {
      let source = '';
      if (event.file) {
        try {
          source = await fs.readFile(resolveInside(root, event.file), 'utf8');
        } catch { /* plik mógł zniknąć */ }
      }
      const tail = output.length > 12_000 ? output.slice(-12_000) : output;
      const parts = [
        `Error: ${event.kind}: ${event.message}`,
        event.file ? `Location: ${event.file}:${event.line ?? '?'}` : 'Location: unknown',
        `Command output (tail):\n${tail}`,
      ];
      if (source) parts.push(`File ${event.file}:\n${numbered(source)}`);
      if (previous.length) {
        parts.push('Previous attempts that did NOT pass verification:\n' +
          previous.map((p, i) => `#${i + 1}: ${p.rationale ?? '(no diagnosis)'} -> ${p.failure}`).join('\n'));
      }

      const response = await client.messages.parse({
        model: CLAUDE_MODEL,
        max_tokens: 16000,
        system: SYSTEM,
        output_config: { effort: attempt > 1 ? 'high' : 'medium', format: zodOutputFormat(FixSchema) },
        messages: [{ role: 'user', content: parts.join('\n\n') }],
      });

      if (response.stop_reason === 'refusal') return null;
      const parsed = response.parsed_output;
      if (!parsed || parsed.edits.length === 0) return null;
      return { rationale: parsed.diagnosis, edits: parsed.edits };
    },
  };
}
