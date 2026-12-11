# Healforge

An editor that fixes failing tests in an isolated copy of your project, proves the fix by re-running your tests, and lets you apply or undo it.

Website and waitlist: https://healforge.pages.dev

## What's here

| Folder | What it is |
|---|---|
| [`healer/`](healer/) | `healer` CLI: detect a failing test, fix it in an isolated copy without secrets, verify with your tests, apply/undo. [README](healer/README.en.md) |
| [`editor/`](editor/) | Healforge desktop editor 0.1 (Electron + Monaco) with the fix loop built in. Windows installer in [Releases](../../releases). |
| [`web/`](web/) | The website and waitlist (Cloudflare Pages + D1). |

## Status

Version 0.1, Windows only. Works today: file tree, tabs, save, quick open, project search, run tests, **Fix error** with a side-by-side diff, apply and undo, focus mode, resume card.

Not built yet: parallel agents, timeline, VS Code settings import, extensions, macOS and Linux builds. The installer is not code-signed yet, so Windows SmartScreen will warn about an unknown publisher.

Isolation is a **directory copy**, not a container: tests running in the copy can reach the network and the rest of your file system.

## Run from source

```sh
cd editor && npm install && npm start      # editor
cd healer && npm test                      # CLI tests
```

## License

Apache-2.0, see [LICENSE](LICENSE). Monaco Editor is MIT-licensed.
