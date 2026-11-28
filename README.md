# Whisper — a lightweight Typora-like markdown app

**[Download the latest macOS DMG](https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Whisper.dmg)** — universal (Apple Silicon + Intel).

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

`.github/workflows/release.yml` builds a **universal** DMG on `macos-15-intel` and attaches
it to a GitHub Release as a stable asset named `Whisper.dmg`.

- Manual: Actions → **Release** → Run workflow
- Or push a tag: `git tag v0.3.0 && git push origin v0.3.0`

Stable download URL (always newest release):

```
https://github.com/Zombiegamer3434/markdownapp/releases/latest/download/Whisper.dmg
```

Builds are ad-hoc signed, so macOS asks once on first launch
(right-click → Open). Notarization steps for an Apple Developer ID are
included as comments in the workflow.

On Linux CI/container `cargo check` needs GTK/WebKit:
`sudo apt install libgtk-3-dev libwebkit2gtk-4.1-dev libayatana-appindicator3-dev librsvg2-dev`

## What works

- Full-height editor, 720px column, light/dark via `prefers-color-scheme`
- Dillinger-style typography: sans body + headings, hairline rule under `h1`/`h2`
- Typora live preview: headings, bold/italic/strikethrough, inline code, links, blockquotes, tables; active line shows raw markdown
- Live blocks: bullet + task lists (`☐`/`☑`, click or `Cmd+Enter` to toggle), ordered lists with hanging indent, GFM tables with aligned columns, fenced code panels, horizontal rules, inline images
- Multi-document tabs with dirty dots (`Cmd+W`, `Cmd+Shift+[` / `]`), 800ms autosave
- Formatting shortcuts: `Cmd+B/I/E`, `Cmd+Shift+X` (strike), `Cmd+K` (link)
- Zoom: `Cmd+=` / `Cmd+-` / `Cmd+0`, plus pinch/wheel; persisted between launches
- Smooth cursor: RAF glide, smooth/hard/off blink, `prefers-reduced-motion` safe
- Open/Save/Save-As via native dialog, native macOS menus, `.md` file associations
- Focus mode toggle, word/char count

## Make it the default Markdown app

After installing the DMG:

1. Right-click any `.md` file → **Get Info**
2. **Open With** → **Whisper** → **Change All…**

Or with `duti`:

```bash
duti -s com.markdownapp.whisper md all
```

## Verify

```bash
npm run verify
```

The runner serves the bundle with `vite preview` on a free port (4173 by default),
runs each headless Playwright check sequentially, and prints a pass/fail table.
CI (`.github/workflows/ci.yml`) runs `npm run check`, the production build,
`cargo check`, and this suite on macOS.

## Structure

- `src/App.svelte` — shell composition + editor lifecycle
- `src/app/` — stores, Tabs, Titlebar, Statusbar, shortcut registry
- `src/editor/` — CodeMirror internals
  - `livePreview/` — one rule per file (`inline/*`, `blocks/*`)
  - `cursor/` — smooth caret
  - `extensions/` — formatting, task toggle, link click
- `src/files/` — dialogs, invoke, open-with, menu events, external links
- `src/styles/` — tokens, shell, editor, widgets
- `src/settings/` — persisted zoom/theme
- `src/lib/editor.ts` — editor bootstrap (composes the pieces above)
- `src-tauri/src/` — `menu`, `open`, `state`, `commands/file` (thin Rust shell)
- `scripts/verify-*.mjs` — headless Playwright regression checks

## Known limitations

- Undo history resets when switching tabs (each tab gets a fresh history).
- Unsaved work is only protected by the close prompt; there is no session restore.
- Autosave overwrites the file without checking for external edits.
- Tables render markdown source per row: inline markup inside cells stays literal.
