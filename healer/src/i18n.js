// Komunikaty narzędzia w dwóch językach. Wybór: HEALER_LANG (pl|en), a bez niego język systemu.
function detect() {
  let v = process.env.HEALER_LANG;
  if (!v) {
    try { v = Intl.DateTimeFormat().resolvedOptions().locale; } catch { v = 'en'; }
  }
  return String(v).toLowerCase().startsWith('pl') ? 'pl' : 'en';
}

export const LANG = detect();

const pl = {
  running: (cmd) => `Uruchamiam: ${cmd}`,
  detected: (e) => `Wykryto: ${e.kind}: ${e.message}${e.file ? ` (${e.file}:${e.line})` : ''}`,
  reproduced: 'Odtworzono błąd w izolowanej kopii.',
  notReproducedLog: 'Uwaga: błąd nie odtworzył się w izolowanej kopii.',
  notReproduced: 'Błąd nie odtwarza się w izolowanej kopii (może zależeć od sekretów, sieci lub stanu zewnętrznego) — brak bezpiecznej weryfikacji.',
  noLocatable: 'Komenda zakończyła się błędem, ale nie udało się zlokalizować żadnego błędu w wyjściu.',
  claudeUnavailable: (msg) => `Claude niedostępny (${msg}) — użyto dostawcy regułowego.`,
  claudeSetup: 'Dostawca Claude wymaga pakietów: npm install @anthropic-ai/sdk zod (w katalogu healer/).',
  noCreds: (fallback) => `Brak poświadczeń Claude (ant auth login lub ANTHROPIC_API_KEY)${fallback ? ' — przechodzę na reguły.' : '.'}`,
  providerError: (name, msg) => `Dostawca ${name} zgłosił błąd: ${msg}`,
  attempt: (n, max, provider, why) => `Próba ${n}/${max} (${provider}): ${why}`,
  verified: (allGreen, after, before) => `Zweryfikowano: ${allGreen ? 'wszystkie testy przechodzą' : `niepowodzeń ${after} (było ${before})`}.`,
  noProposal: 'Żaden dostawca nie zaproponował poprawki dla tego błędu.',
  reportNotFound: (id) => `Nie znaleziono raportu ${id}`,
  onlyVerified: (id, status) => `Raport ${id} ma status „${status}” — stosuję tylko zweryfikowane poprawki.`,
  alreadyApplied: (id) => `Poprawka ${id} jest już zastosowana.`,
  projectChanged: (msg) => `Projekt zmienił się od czasu naprawy: ${msg}`,
  notApplied: (id) => `Poprawka ${id} nie jest zastosowana.`,
  pathOutside: (file) => `Ścieżka poza projektem: ${file}`,
  occurrences: (file, n) => `Fragment do zamiany w ${file} występuje ${n} razy (wymagane: 1)`,
  timeout: (ms) => `przekroczono limit czasu ${ms} ms`,
  ruleUndefined: (expr, kind, prop) => `\`${expr}\` może być ${kind}, więc odczyt \`.${prop}\` rzuca TypeError. Użyto opcjonalnego łańcuchowania${prop === 'length' ? ' z wartością domyślną 0' : ''}.`,
  ruleNotFn: (callee) => `\`${callee}\` nie zawsze jest funkcją (opcjonalny callback). Wywołanie zabezpieczono operatorem \`?.()\`.`,
  diagnosisLanguage: 'Polish',
};

const en = {
  running: (cmd) => `Running: ${cmd}`,
  detected: (e) => `Detected: ${e.kind}: ${e.message}${e.file ? ` (${e.file}:${e.line})` : ''}`,
  reproduced: 'Reproduced the error in an isolated copy.',
  notReproducedLog: 'Warning: the error did not reproduce in the isolated copy.',
  notReproduced: 'The error does not reproduce in the isolated copy (it may depend on secrets, network or external state) — no safe way to verify a fix.',
  noLocatable: 'The command failed, but no error with a location could be found in its output.',
  claudeUnavailable: (msg) => `Claude unavailable (${msg}) — using the rule-based provider.`,
  claudeSetup: 'The Claude provider needs packages: npm install @anthropic-ai/sdk zod (in the healer/ directory).',
  noCreds: (fallback) => `No Claude credentials (ant auth login or ANTHROPIC_API_KEY)${fallback ? ' — falling back to rules.' : '.'}`,
  providerError: (name, msg) => `Provider ${name} failed: ${msg}`,
  attempt: (n, max, provider, why) => `Attempt ${n}/${max} (${provider}): ${why}`,
  verified: (allGreen, after, before) => `Verified: ${allGreen ? 'all tests pass' : `${after} failing (was ${before})`}.`,
  noProposal: 'No provider proposed a fix for this error.',
  reportNotFound: (id) => `Report ${id} not found`,
  onlyVerified: (id, status) => `Report ${id} has status "${status}" — only verified fixes can be applied.`,
  alreadyApplied: (id) => `Fix ${id} is already applied.`,
  projectChanged: (msg) => `The project changed since the fix was made: ${msg}`,
  notApplied: (id) => `Fix ${id} is not applied.`,
  pathOutside: (file) => `Path outside the project: ${file}`,
  occurrences: (file, n) => `The text to replace occurs ${n} times in ${file} (expected exactly 1)`,
  timeout: (ms) => `timed out after ${ms} ms`,
  ruleUndefined: (expr, kind, prop) => `\`${expr}\` can be ${kind}, so reading \`.${prop}\` throws a TypeError. Added optional chaining${prop === 'length' ? ' with a default of 0' : ''}.`,
  ruleNotFn: (callee) => `\`${callee}\` is not always a function (optional callback). Guarded the call with \`?.()\`.`,
  diagnosisLanguage: 'English',
};

export const m = LANG === 'pl' ? pl : en;
