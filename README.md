# Bare — barebones Typora-like markdown app

**[Download the latest macOS DMG](https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Bare.dmg)** — Apple Silicon (arm64). Need Intel support? [`Bare-universal.dmg`](https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Bare-universal.dmg).

Tauri 2 + Svelte 5 + CodeMirror 6. Lightweight (<15MB target), Typora-style live preview, smooth cursor.

## Run frontend only (works anywhere)

```bash
npm install
npm run dev      # http://localhost:1420
```

## Run as desktop app (macOS for now, Win/Linux later)

Requires Rust + Tauri system deps. On macOS:

```bash
# once
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh

npm install
npm run tauri dev
```

Bundle:

```bash
npm run tauri build
```

## Releases (GitHub Actions)

`.github/workflows/release.yml` builds two macOS DMGs on `macos-15-intel` and attaches
them to a GitHub Release:

- `Bare.dmg` — arm64 (Apple Silicon), primary download
- `Bare-universal.dmg` — arm64 + Intel

- Manual: Actions → **Release** → Run workflow
- Or push a tag: `git tag v0.1.0 && git push origin v0.1.0`

Stable download URL (always newest release):

```
https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Bare.dmg
```

Builds are ad-hoc signed, so macOS asks once on first launch
(right-click → Open). Notarization steps for an Apple Developer ID are
included as comments in the workflow.

On Linux CI/container `cargo check` needs GTK/WebKit:
`sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev`

## What works (MVP)

- Full-height editor, 720px column, light/dark via `prefers-color-scheme`
- Typora live hiding: `# ** * ~~ \`code\` [link](url)` hide when line unfocused
- Smooth cursor: RAF exponential lerp ~120ms, blink pause 400ms, teleport >3 lines, `prefers-reduced-motion` safe (see README-SMOOTH.md)
- Open/Save/Save-As via native dialog + `Cmd-O/S/Shift-S`, menu events, dirty dot, 800ms autosave
- Focus mode toggle, word/char count

## Structure

- `src/App.svelte` — shell + file wiring
- `src/lib/editor.ts` — CM6 setup + livePreview plugin
- `src/lib/smoothCursor.ts/.css` — smooth caret
- `src/lib/tauriFile.ts` — Tauri dialog/invoke helpers (no-op in browser)
- `src-tauri/src/main.rs` — `open_file`/`save_file` commands + native menus
