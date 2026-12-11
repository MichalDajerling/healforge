# healer — pętla naprawcza Healforge (MVP)

`healer` uruchamia testy Twojego projektu, a gdy coś się sypie:

1. lokalizuje błąd (stosy Node.js, błędy kompilatora TypeScript, tracebacki Pythona),
2. kopiuje projekt do katalogu tymczasowego **bez sekretów** (`.env*`, kluczy, `.npmrc`…) i bez zmiennych środowiskowych z `KEY`/`TOKEN`/`SECRET`/`PASSWORD` w nazwie,
3. odtwarza błąd w kopii i przygotowuje poprawkę (model Claude albo wbudowane reguły),
4. uruchamia testy ponownie i uznaje poprawkę za **zweryfikowaną** tylko wtedy, gdy błąd zniknął, a liczba nieudanych testów nie wzrosła,
5. zapisuje raport w `.forge/heals/<id>/report.json` — **Twoich plików nie zmienia**, dopóki nie wywołasz `apply`.

Wymaga Node.js ≥ 20. Komunikaty po polsku lub angielsku (`--lang pl|en`, domyślnie `HEALER_LANG` albo język systemu). English: [README.en.md](README.en.md).

## Szybki start (demo, bez klucza API)

Z katalogu `healer/`:

```bash
cp -r examples/shop /tmp/shop-demo          # pracuj na kopii, przykład ma celowy błąd
node bin/healer.js run --cmd "npm test" --cwd /tmp/shop-demo
node bin/healer.js apply <id> --cwd /tmp/shop-demo   # id z wyniku powyżej
node bin/healer.js undo  <id> --cwd /tmp/shop-demo
node bin/healer.js list  --cwd /tmp/shop-demo
```

Na Windows w PowerShell zamiast `cp -r` użyj `Copy-Item -Recurse examples\shop $env:TEMP\shop-demo`.

## Model Claude

Bez poświadczeń `healer` używa wbudowanych reguł (wąski zestaw typowych błędów `TypeError`). Żeby naprawiał dowolne błędy:

```bash
npm install            # w katalogu healer/ — instaluje @anthropic-ai/sdk i zod
ant auth login         # albo ustaw ANTHROPIC_API_KEY
node bin/healer.js run --cmd "npm test" --cwd <projekt> --provider claude
```

Domyślnie (`--provider auto`) najpierw próbuje Claude (`claude-opus-5-5`), a gdy go nie ma — reguł. Każde wywołanie modelu jest płatne według cennika API.

## Opcje

| Opcja | Znaczenie |
|---|---|
| `--cmd "<komenda>"` | komenda testów, np. `npm test`, `pytest`, `npx tsc --noEmit` |
| `--cwd <katalog>` | katalog projektu (domyślnie bieżący) |
| `--provider auto\|rules\|claude` | źródło poprawek |
| `--max-attempts <n>` | liczba prób (domyślnie 3) |
| `--timeout <s>` | limit czasu jednego uruchomienia testów (domyślnie 300) |
| `--apply` | od razu zastosuj zweryfikowaną poprawkę |
| `--json` | wynik jako JSON (do integracji z edytorem) |
| `--lang pl\|en` | język komunikatów |

Kody wyjścia: `0` — brak błędów albo poprawka zweryfikowana; `2` — nie udało się naprawić (kod nietknięty); `1` — błąd użycia.

## Testy

```bash
npm test
```

## Ograniczenia MVP (przeczytaj przed użyciem na prawdziwym projekcie)

- Izolacja to **kopia katalogu**, nie kontener: testy uruchamiane w kopii mają dostęp do sieci i do reszty systemu plików. `node_modules` jest dowiązane (nie kopiowane). Docelowo: mikro-VM/kontener (patrz `openspec/changes/flowforge-ai-native-editor/design.md`, D3).
- Reguły offline obsługują tylko `Cannot read properties of undefined/null` i `x is not a function`.
- Weryfikacja zależy od tego, czy Twoje testy w ogóle pokrywają naprawiane miejsce.
- Dodaj `.forge/` do `.gitignore` projektu.
