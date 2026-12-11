# Healforge

An editor that fixes failing tests in an isolated copy of your project, proves the fix by re-running your tests, and lets you apply or undo it.

Website and waitlist: https://healforge.pages.dev

## What's here

| Folder | What it is |
|---|---|
| [`healer/`](healer/) | `healer` CLI: detect a failing test, fix it in an isolated copy without secrets, verify with your tests, apply/undo. [README](healer/README.en.md) |
| [`editor/`](editor/) | Healforge desktop editor 0.2 (Electron + Monaco) with the fix loop built in. Windows installer in [Releases](../../releases). |
| [`web/`](web/) | The website and waitlist (Cloudflare Pages + D1). |

## Status

Version 0.2, Windows only. Works today: file tree, tabs, save, quick open, project search, syntax highlighting, run tests, **Fix error** with a side-by-side diff, apply and undo, focus mode, resume card.

New in 0.2:

- **Assistant (Claude).** A chat panel that reads and searches the open project and proposes edits. Each edit is shown as a diff and written only when you click Apply. It uses your own Anthropic API key, stored encrypted by Windows, and asks for consent before anything is sent. It never reads `.env` files or private keys. The same consent lets **Fix error** use Claude; without it, Fix error uses local rules only.
- **Dictation.** Press **Mów** (or Ctrl+Shift+M) and speak; the text appears in the assistant's input box. Speech recognition is Whisper running on your computer. The recording never leaves the machine. The model (about 75 MB) is downloaded once, on first use.
- **Read aloud.** The assistant's replies can be read out with the Windows system voice.

Not built yet: parallel agents, timeline, VS Code settings import, extensions, macOS and Linux builds. The installer is not code-signed yet, so Windows SmartScreen will warn about an unknown publisher.

Isolation is a **directory copy**, not a container: tests running in the copy can reach the network and the rest of your file system.

## Run from source

```sh
cd editor && npm install && npm start      # editor
cd healer && npm test                      # CLI tests
```

## License

Apache-2.0, see [LICENSE](LICENSE). Monaco Editor is MIT-licensed.
