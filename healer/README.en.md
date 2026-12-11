# healer — Healforge self-healing loop (MVP)

`healer` runs your project's tests, and when something breaks it:

1. locates the error (Node.js stack traces, TypeScript compiler errors, Python tracebacks),
2. copies the project to a temporary directory **without secrets** (`.env*`, keys, `.npmrc`…) and without environment variables whose names contain `KEY`/`TOKEN`/`SECRET`/`PASSWORD`,
3. reproduces the error in that copy and prepares a fix (Claude, or built-in rules),
4. reruns the tests and marks the fix **verified** only if the error is gone and the number of failing tests did not go up,
5. saves a report to `.forge/heals/<id>/report.json`. **Your files stay unchanged** until you run `apply`.

Requires Node.js ≥ 20. Messages are in English or Polish (`--lang en|pl`). Without the flag, healer uses `HEALER_LANG` or your system locale.

## Quick start (demo, no API key)

From the `healer/` directory:

```bash
cp -r examples/shop /tmp/shop-demo          # work on a copy; the example has a deliberate bug
node bin/healer.js run --cmd "npm test" --cwd /tmp/shop-demo
node bin/healer.js apply <id> --cwd /tmp/shop-demo   # id from the output above
node bin/healer.js undo  <id> --cwd /tmp/shop-demo
node bin/healer.js list  --cwd /tmp/shop-demo
```

On Windows PowerShell, use `Copy-Item -Recurse examples\shop $env:TEMP\shop-demo` instead of `cp -r`.

## Using Claude

Without credentials, `healer` uses built-in rules, which cover a narrow set of common `TypeError`s. To fix arbitrary errors:

```bash
npm install            # in healer/ — installs @anthropic-ai/sdk and zod
ant auth login         # or set ANTHROPIC_API_KEY
node bin/healer.js run --cmd "npm test" --cwd <project> --provider claude
```

The default (`--provider auto`) tries Claude (`claude-opus-5-5`) first and falls back to the rules when Claude isn't available. Every model call is billed at API rates.

## Options

| Option | Meaning |
|---|---|
| `--cmd "<command>"` | test command, e.g. `npm test`, `pytest`, `npx tsc --noEmit` |
| `--cwd <dir>` | project directory (default: current) |
| `--provider auto\|rules\|claude` | where fixes come from |
| `--max-attempts <n>` | number of attempts (default: 3) |
| `--timeout <s>` | time limit for one test run (default: 300) |
| `--apply` | apply a verified fix right away |
| `--json` | JSON output (for editor integration) |
| `--lang pl\|en` | message language |

Exit codes:

- `0`: no errors, or a verified fix.
- `2`: could not fix; your code is untouched.
- `1`: usage error.

## Tests

```bash
npm test
```

## MVP limitations (read before using on a real project)

- Isolation is a **directory copy**, not a container. Tests running in the copy can reach the network and the rest of the file system. `node_modules` is linked, not copied. The planned isolation is a micro-VM or container (see `openspec/changes/flowforge-ai-native-editor/design.md`, D3).
- The offline rules handle only `Cannot read properties of undefined/null` and `x is not a function`.
- Verification is only as good as your tests' coverage of the code being fixed.
- Add `.forge/` to your project's `.gitignore`.
