import fs from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { runCommand, safeEnv } from './runner.js';
import { parseErrors, failCount } from './parse.js';
import { createSandbox } from './sandbox.js';
import { applyEdits, revertChanges, unifiedDiff, resolveInside, PatchError } from './patch.js';
import { rulesProvider } from './providers/rules.js';
import { createClaudeProvider, ProviderSetupError } from './providers/claude.js';
import { m } from './i18n.js';

export class HealerError extends Error {}

const tail = (s, n = 4000) => (s.length > n ? s.slice(-n) : s);

export function healsDir(root) {
  return path.join(root, '.forge', 'heals');
}

function newId() {
  const stamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, '').replace('T', '-');
  return `${stamp}-${crypto.randomBytes(2).toString('hex')}`;
}

/** @param {'auto'|'rules'|'claude'} name @param {string[]} notes */
async function resolveProviders(name, notes, apiKey, sdk) {
  if (name === 'rules') return [rulesProvider];
  try {
    const claude = await createClaudeProvider({ apiKey, sdk });
    return name === 'claude' ? [claude] : [claude, rulesProvider];
  } catch (err) {
    if (!(err instanceof ProviderSetupError)) throw err;
    if (name === 'claude') throw new HealerError(err.message);
    notes.push(m.claudeUnavailable(err.message));
    return [rulesProvider];
  }
}

function isAuthError(provider, err) {
  if (provider.Anthropic && err instanceof provider.Anthropic.AuthenticationError) return true;
  // SDK rzuca zwykły Error jeszcze przed wysłaniem żądania, gdy nie znajdzie żadnych poświadczeń.
  return provider.name === 'claude' && /authentication method/i.test(String(err?.message));
}

/**
 * Pętla naprawcza: wykrycie → izolacja → poprawka → weryfikacja → raport.
 * @param {{ root: string, cmd: string, provider?: 'auto'|'rules'|'claude', maxAttempts?: number, timeoutMs?: number, log?: (msg: string) => void, apiKey?: string, sdk?: object }} opts
 */
export async function heal({ root, cmd, provider = 'auto', maxAttempts = 3, timeoutMs = 300_000, log = () => {}, apiKey, sdk }) {
  root = path.resolve(root);
  const env = safeEnv();
  /** @type {string[]} */
  const notes = [];

  log(m.running(cmd));
  const baseline = await runCommand(cmd, { cwd: root, env, timeoutMs });
  if (baseline.code === 0) {
    return { status: 'clean', cmd, root, before: { code: 0, failCount: failCount(baseline.output) } };
  }

  const id = newId();
  const events = parseErrors(baseline.output, root);
  const target = events[0] ?? null;
  const baseFail = failCount(baseline.output);
  /** @type {any} */
  const report = {
    id, status: 'unresolved', createdAt: new Date().toISOString(), cmd, root,
    target, otherErrors: events.slice(1).map(({ kind, message, file, line }) => ({ kind, message, file, line })),
    before: { code: baseline.code, failCount: baseFail, outputTail: tail(baseline.output) },
    after: null, sandbox: null, attempts: [], edits: [], diff: '', notes, applied: false,
  };

  if (!target) {
    notes.push(m.noLocatable);
    return save(root, report);
  }
  log(m.detected(target));

  const providers = await resolveProviders(provider, notes, apiKey, sdk);
  const sandbox = await createSandbox(root);
  report.sandbox = { removedSecrets: sandbox.removed };
  try {
    const repro = await runCommand(cmd, { cwd: sandbox.dir, env, timeoutMs });
    const reproduced = parseErrors(repro.output, sandbox.dir).some((e) => e.key === target.key);
    report.sandbox.reproduced = reproduced;
    log(reproduced ? m.reproduced : m.notReproducedLog);
    if (!reproduced) {
      notes.push(m.notReproduced);
      return save(root, report);
    }

    /** @type {{ rationale?: string, failure: string }[]} */
    const previous = [];
    let attempt = 0;
    let pi = 0;
    let providerAttempt = 0;
    while (attempt < maxAttempts && pi < providers.length) {
      const p = providers[pi];
      providerAttempt += 1;
      let proposal;
      try {
        proposal = await p.propose({ event: target, root: sandbox.dir, output: repro.output, attempt: providerAttempt, previous });
      } catch (err) {
        if (isAuthError(p, err)) notes.push(m.noCreds(pi + 1 < providers.length));
        else notes.push(m.providerError(p.name, err.message));
        pi += 1; providerAttempt = 0;
        continue;
      }
      if (!proposal) { pi += 1; providerAttempt = 0; continue; }

      attempt += 1;
      log(m.attempt(attempt, maxAttempts, p.name, proposal.rationale));
      const record = { n: attempt, provider: p.name, rationale: proposal.rationale, edits: proposal.edits, verified: false, result: null };
      report.attempts.push(record);

      let changes;
      try {
        changes = await applyEdits(sandbox.dir, proposal.edits);
      } catch (err) {
        if (!(err instanceof PatchError)) throw err;
        record.result = { error: err.message };
        previous.push({ rationale: proposal.rationale, failure: err.message });
        continue;
      }

      const after = await runCommand(cmd, { cwd: sandbox.dir, env, timeoutMs });
      const afterFail = failCount(after.output);
      const stillThere = parseErrors(after.output, sandbox.dir).some((e) => e.key === target.key);
      const notWorse = after.code === 0 || (afterFail !== null && baseFail !== null && afterFail <= baseFail);
      record.verified = !stillThere && notWorse && !after.timedOut;
      record.result = { code: after.code, failCount: afterFail, targetStillPresent: stillThere };

      if (record.verified) {
        report.status = 'verified';
        report.edits = proposal.edits;
        report.diff = changes.map((c) => unifiedDiff(c.file, c.before, c.after)).join('\n');
        report.after = { code: after.code, failCount: afterFail, outputTail: tail(after.output) };
        log(m.verified(after.code === 0, afterFail, baseFail));
        break;
      }
      await revertChanges(sandbox.dir, changes);
      previous.push({
        rationale: proposal.rationale,
        failure: stillThere ? 'target error still present' : `failures increased to ${afterFail ?? 'unknown'} (exit ${after.code})`,
      });
    }
    if (report.status !== 'verified' && report.attempts.length === 0) {
      notes.push(m.noProposal);
    }
  } finally {
    await sandbox.cleanup();
  }
  return save(root, report);
}

async function save(root, report) {
  const dir = path.join(healsDir(root), report.id);
  await fs.mkdir(dir, { recursive: true });
  await fs.writeFile(path.join(dir, 'report.json'), JSON.stringify(report, null, 2), 'utf8');
  return report;
}

export async function loadReport(root, id) {
  const file = path.join(healsDir(path.resolve(root)), path.basename(id), 'report.json');
  try {
    return JSON.parse(await fs.readFile(file, 'utf8'));
  } catch {
    throw new HealerError(m.reportNotFound(id));
  }
}

export async function listReports(root) {
  const dir = healsDir(path.resolve(root));
  let ids = [];
  try { ids = await fs.readdir(dir); } catch { return []; }
  const out = [];
  for (const id of ids.sort()) {
    try { out.push(await loadReport(root, id)); } catch { /* uszkodzony wpis */ }
  }
  return out;
}

/** Stosuje zweryfikowaną poprawkę w projekcie, z kopią zapasową. */
export async function applyReport(root, id) {
  root = path.resolve(root);
  const report = await loadReport(root, id);
  if (report.status !== 'verified') throw new HealerError(m.onlyVerified(id, report.status));
  if (report.applied) throw new HealerError(m.alreadyApplied(id));

  const backupDir = path.join(healsDir(root), report.id, 'backup');
  const files = [...new Set(report.edits.map((e) => e.file))];
  for (const file of files) {
    const target = path.join(backupDir, file);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.copyFile(resolveInside(root, file), target);
  }
  try {
    await applyEdits(root, report.edits);
  } catch (err) {
    if (err instanceof PatchError) throw new HealerError(m.projectChanged(err.message));
    throw err;
  }
  report.applied = true;
  report.appliedAt = new Date().toISOString();
  report.backupFiles = files;
  await save(root, report);
  return report;
}

/** Przywraca pliki z kopii zapasowej zastosowanej poprawki. */
export async function undoReport(root, id) {
  root = path.resolve(root);
  const report = await loadReport(root, id);
  if (!report.applied) throw new HealerError(m.notApplied(id));
  const backupDir = path.join(healsDir(root), report.id, 'backup');
  for (const file of report.backupFiles) {
    await fs.copyFile(path.join(backupDir, file), resolveInside(root, file));
  }
  report.applied = false;
  report.undoneAt = new Date().toISOString();
  await save(root, report);
  return report;
}
