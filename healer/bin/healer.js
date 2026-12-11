#!/usr/bin/env node
import { parseArgs } from 'node:util';

const OPTIONS = {
  cmd: { type: 'string' },
  cwd: { type: 'string', default: process.cwd() },
  provider: { type: 'string', default: 'auto' },
  'max-attempts': { type: 'string', default: '3' },
  timeout: { type: 'string', default: '300' },
  apply: { type: 'boolean', default: false },
  json: { type: 'boolean', default: false },
  lang: { type: 'string' },
  help: { type: 'boolean', short: 'h', default: false },
};

let parsed, parseError;
try {
  parsed = parseArgs({ allowPositionals: true, options: OPTIONS });
} catch (err) {
  parseError = err;
}

// Język trzeba ustawić, zanim moduły wczytają słownik komunikatów.
const langArg = parsed?.values.lang;
if (langArg !== undefined) {
  if (!['pl', 'en'].includes(langArg)) {
    process.stderr.write('healer: --lang must be pl or en / --lang musi być pl albo en\n');
    process.exit(1);
  }
  process.env.HEALER_LANG = langArg;
}

const { LANG } = await import('../src/i18n.js');
const { heal, applyReport, undoReport, listReports, HealerError } = await import('../src/heal.js');

const T = {
  pl: {
    help: `healer — pętla naprawcza Healforge (MVP)

Użycie:
  healer run --cmd "<komenda testów>" [opcje]   wykryj błąd, napraw w izolacji, zweryfikuj
  healer apply <id> [--cwd <katalog>]           zastosuj zweryfikowaną poprawkę (z kopią zapasową)
  healer undo <id>  [--cwd <katalog>]           cofnij zastosowaną poprawkę
  healer list       [--cwd <katalog>]           pokaż zapisane naprawy

Opcje:
  --cwd <katalog>        katalog projektu (domyślnie bieżący)
  --provider <nazwa>     auto | rules | claude (domyślnie auto)
  --max-attempts <n>     maksymalna liczba prób (domyślnie 3)
  --timeout <sekundy>    limit czasu jednego uruchomienia testów (domyślnie 300)
  --apply                od razu zastosuj poprawkę, jeśli jest zweryfikowana
  --json                 wynik jako JSON
  --lang <pl|en>         język komunikatów (domyślnie HEALER_LANG albo język systemu)
  -h, --help             ta pomoc

Kody wyjścia: 0 brak błędów lub poprawka zweryfikowana, 2 nie udało się naprawić, 1 błąd użycia.`,
    needCmd: 'podaj --cmd "<komenda testów>"',
    badProvider: '--provider musi być auto, rules albo claude',
    badAttempts: '--max-attempts musi być liczbą całkowitą ≥ 1',
    badTimeout: '--timeout musi być liczbą sekund > 0',
    clean: '✓ Testy przechodzą — nie ma czego naprawiać.',
    verified: (id, p) => `✓ ZWERYFIKOWANA poprawka [${id}] (dostawca: ${p})`,
    before: (c, f) => `  Przed: kod ${c}, niepowodzeń ${f}`,
    after: (c, f) => `  Po:    kod ${c}, niepowodzeń ${f}`,
    secrets: (list) => `  Pominięte w kopii pliki z sekretami: ${list}`,
    appliedUndo: (id) => `  Zastosowano. Cofnięcie: healer undo ${id}`,
    applyHint: (id) => `  Zastosuj: healer apply ${id}`,
    unresolved: (id) => `✗ Nie udało się zweryfikować poprawki [${id}].`,
    error: (k, msg) => `  Błąd: ${k}: ${msg}`,
    attempt: (n, p, why, res) => `  Próba ${n} (${p}): ${why} → ${res ?? 'nie przeszła weryfikacji'}`,
    untouched: '  Kod projektu nie został zmieniony.',
    needId: (c) => `podaj identyfikator: healer ${c} <id>`,
    applied: (id, files) => `✓ Zastosowano poprawkę ${id} (${files}). Cofnięcie: healer undo ${id}`,
    undone: (id) => `✓ Cofnięto poprawkę ${id}.`,
    appliedCol: 'zastosowana ',
    noReports: 'Brak zapisanych napraw.',
    unknown: (c) => `nieznana komenda „${c}”`,
  },
  en: {
    help: `healer — Healforge self-healing loop (MVP)

Usage:
  healer run --cmd "<test command>" [options]   detect an error, fix it in isolation, verify
  healer apply <id> [--cwd <dir>]               apply a verified fix (with a backup)
  healer undo <id>  [--cwd <dir>]               undo an applied fix
  healer list       [--cwd <dir>]               list saved fixes

Options:
  --cwd <dir>            project directory (default: current)
  --provider <name>      auto | rules | claude (default: auto)
  --max-attempts <n>     maximum number of attempts (default: 3)
  --timeout <seconds>    time limit for one test run (default: 300)
  --apply                apply the fix right away if it is verified
  --json                 print the result as JSON
  --lang <pl|en>         message language (default: HEALER_LANG or system locale)
  -h, --help             this help

Exit codes: 0 clean or fix verified, 2 could not fix, 1 usage error.`,
    needCmd: 'pass --cmd "<test command>"',
    badProvider: '--provider must be auto, rules or claude',
    badAttempts: '--max-attempts must be an integer ≥ 1',
    badTimeout: '--timeout must be a number of seconds > 0',
    clean: '✓ Tests pass — nothing to fix.',
    verified: (id, p) => `✓ VERIFIED fix [${id}] (provider: ${p})`,
    before: (c, f) => `  Before: exit ${c}, ${f} failing`,
    after: (c, f) => `  After:  exit ${c}, ${f} failing`,
    secrets: (list) => `  Secret files left out of the copy: ${list}`,
    appliedUndo: (id) => `  Applied. To undo: healer undo ${id}`,
    applyHint: (id) => `  To apply: healer apply ${id}`,
    unresolved: (id) => `✗ Could not verify a fix [${id}].`,
    error: (k, msg) => `  Error: ${k}: ${msg}`,
    attempt: (n, p, why, res) => `  Attempt ${n} (${p}): ${why} → ${res ?? 'failed verification'}`,
    untouched: '  Your project code was not changed.',
    needId: (c) => `pass an id: healer ${c} <id>`,
    applied: (id, files) => `✓ Applied fix ${id} (${files}). To undo: healer undo ${id}`,
    undone: (id) => `✓ Undid fix ${id}.`,
    appliedCol: 'applied     ',
    noReports: 'No saved fixes.',
    unknown: (c) => `unknown command "${c}"`,
  },
}[LANG];

function fail(msg) {
  process.stderr.write(`healer: ${msg}\n`);
  process.exit(1);
}

if (parseError) fail(`${parseError.message}\n\n${T.help}`);

const { values: opt, positionals } = parsed;
const [command, id] = positionals;
const out = (obj, text) => process.stdout.write(opt.json ? `${JSON.stringify(obj, null, 2)}\n` : `${text}\n`);
const log = opt.json ? () => {} : (msg) => process.stdout.write(`· ${msg}\n`);

try {
  if (opt.help || !command) {
    process.stdout.write(`${T.help}\n`);
    process.exit(0);
  }

  if (command === 'run') {
    if (!opt.cmd) fail(T.needCmd);
    if (!['auto', 'rules', 'claude'].includes(opt.provider)) fail(T.badProvider);
    const maxAttempts = Number(opt['max-attempts']);
    const timeoutMs = Number(opt.timeout) * 1000;
    if (!Number.isInteger(maxAttempts) || maxAttempts < 1) fail(T.badAttempts);
    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) fail(T.badTimeout);

    const report = await heal({ root: opt.cwd, cmd: opt.cmd, provider: opt.provider, maxAttempts, timeoutMs, log });
    if (report.status === 'clean') {
      out(report, T.clean);
      process.exit(0);
    }
    if (report.status === 'verified' && opt.apply) await applyReport(opt.cwd, report.id).then((r) => Object.assign(report, r));

    const lines = [''];
    for (const n of report.notes) lines.push(`! ${n}`);
    if (report.status === 'verified') {
      const a = report.attempts.at(-1);
      lines.push(T.verified(report.id, a.provider));
      lines.push(`  ${a.rationale}`, '', report.diff, '');
      lines.push(T.before(report.before.code, report.before.failCount ?? '?'));
      lines.push(T.after(report.after.code, report.after.failCount ?? '?'));
      if (report.sandbox.removedSecrets.length) lines.push(T.secrets(report.sandbox.removedSecrets.join(', ')));
      lines.push(report.applied ? T.appliedUndo(report.id) : T.applyHint(report.id));
    } else {
      lines.push(T.unresolved(report.id));
      if (report.target) lines.push(T.error(report.target.kind, report.target.message));
      for (const a of report.attempts) lines.push(T.attempt(a.n, a.provider, a.rationale, a.result?.error));
      lines.push(T.untouched);
    }
    out(report, lines.join('\n'));
    process.exit(report.status === 'verified' ? 0 : 2);
  }

  if (command === 'apply' || command === 'undo') {
    if (!id) fail(T.needId(command));
    const report = command === 'apply' ? await applyReport(opt.cwd, id) : await undoReport(opt.cwd, id);
    out(report, command === 'apply' ? T.applied(id, report.backupFiles.join(', ')) : T.undone(id));
    process.exit(0);
  }

  if (command === 'list') {
    const reports = await listReports(opt.cwd);
    const text = reports.length
      ? reports.map((r) => `${r.id}  ${r.status.padEnd(10)} ${r.applied ? T.appliedCol : '            '} ${r.target ? `${r.target.kind}: ${r.target.message}` : ''}`).join('\n')
      : T.noReports;
    out(reports.map(({ id, status, applied, target }) => ({ id, status, applied, target })), text);
    process.exit(0);
  }

  fail(`${T.unknown(command)}\n\n${T.help}`);
} catch (err) {
  if (err instanceof HealerError) fail(err.message);
  throw err;
}
