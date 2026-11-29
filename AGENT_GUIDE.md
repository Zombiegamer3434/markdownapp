# Whisper — agent guide

Read this one file first. It tells you what the project is, where every kind of
code lives, which files to open for a given task, how to run it, and what will
bite you. `AGENTS.md` has the hard rules; this file has the map and the recipes.

---

## 1. What this is

Whisper is a lightweight, Typora-like Markdown editor for macOS, shipped as a
universal DMG. Plain `.md` files on disk, no vault, no database.

- **Shell**: Tauri 2 (Rust) + Svelte 5 (runes/legacy as found) + TypeScript
- **Editor**: CodeMirror 6 with a custom live-preview decoration layer
- **Targets**: macOS first, Windows/Linux later (avoid macOS-only code outside
  the update/cask paths)
- **Product rules**: ship fast over feature-complete; no export/publish/sync;
  no math/Mermaid/footnotes rendering yet; motion everywhere (see AGENTS.md)

Version lives in **three** files (`package.json`, `src-tauri/tauri.conf.json`,
`src-tauri/Cargo.toml`). `node scripts/check-version.mjs` enforces it.

---

## 2. Where everything lives

```
src/
  App.svelte                  composition: editor lifecycle, settings/update UI, menu wiring
  main.ts                     mounts App
  app/                        shell state + widgets (NO CodeMirror, NO Tauri imports)
    documents.ts              document state machine: autosave, save/save-as, rename,
                              close/quit, tab queue, conflict handling (framework-free)
    fileBackend.ts            FileBackend interface + tauri + in-memory implementations
    stores.ts                 public shell stores (openDocs, activeIndex, focusMode, ...)
    shortcuts.ts              keyboard registry (Mod+S/O/W/...); one source for chords
    devApi.ts                 DEV-only window.__whisperTabs test API
    Tabs.svelte               tab strip: +, dirty dot, double-click rename, animations
    Titlebar.svelte           doc name, Open/Save, Focus, gear
    Statusbar.svelte          counts, zoom hint, error/status message
    Settings.svelte           settings modal (fonts, theme, zoom, text width)
    UpdateDialog.svelte       check-for-updates modal + Homebrew upgrade
  editor/
    livePreview/
      index.ts                buildLiveDecorations: walks the doc, runs rules, sorts set
      context.ts              LineContext, regexes, claim helpers, URL parsing
      document.ts             document-level data (reference definitions)
      inline/                 headings, emphasis, links, code, autolinks, entities,
                              escapes, html, plugins (emoji/sub/sup/ins/mark),
                              typographer, breaks
      blocks/                 lists, tasks, fences, hr, images, quotes, tables
    cursor/
      smoothCursor.ts         custom caret overlay (glide, blink modes)
      caret.css               caret geometry, blink, reduced motion
    extensions/
      format.ts               Mod+B/I/E/Shift+X/K commands + setHeading
      taskToggle.ts           gutter click + Mod+Enter task toggle
      linkClick.ts            click-to-open links (Alt+click keeps the caret)
      listEnter.ts            Enter de-nest/exit for list items
  files/                      ALL OS/Tauri access (the shell must import only this)
    index.ts                  public re-exports
    app.ts                    quitApp, appVersion, resolveImageSrc (convertFileSrc)
    invoke.ts                 isTauri, tauriInvoke
    dialogs.ts                open/save/save-as, pickSavePath, FileError types
    openWith.ts               take_pending_file, open-path listener, read file
    menu.ts                   onMenuEvent
    confirm.ts                native confirmDiscard (+ DEV override)
    window.ts                 close guard (flush + prompt + allow-destroy)
    eol.ts                    detect/convert CRLF (pure)
    rename.ts                 rename command wrapper
    update.ts                 release check + Homebrew status/upgrade wrappers
  settings/                   persisted settings (zoom, theme, fonts, measure)
  styles/                     tokens, shell, editor, widgets, extensions, index
  lib/editor.ts               editor bootstrap: CM state, extensions, theme, keymaps
scripts/
  verify-*.mjs                one headless check per feature area
  lib/harness.mjs             shared Playwright harness (APP_URL, viewport, scroll helpers)
  verify-all.mjs              builds + serves preview + runs every suite
  dev-build.sh                fast local debug .app / DMG
  check-version.mjs           three-file version check
  bump-cask.mjs               stable cask version/url/sha updater
  write-dev-cask.mjs          dev cask generator
  verify-cask.mjs             static cask checks (optional sha download)
  fixtures/markdown-it.md     the markdown-it compatibility fixture
src-tauri/
  src/main.rs                 builder, plugins, invoke_handler, run loop
  src/menu.rs                 native menu tree + menu-* forwarding
  src/open.rs                 RunEvent::Opened + argv, pending file
  src/state.rs                PendingFile + take_pending_file
  src/commands/file.rs        open/save (atomic, mtime, permissions), rename
  src/commands/app.rs         quit_app
  src/commands/update.rs      GitHub release check (curl), Homebrew status/upgrade
  tauri.conf.json             window, bundle, CSP, file associations
  tauri.dev.conf.json         fast-build override (vite-only beforeBuildCommand)
  capabilities/default.json   permissions (window destroy, dialog, opener)
.github/workflows/
  verify.yml                  reusable verify job (check/build/cargo/Playwright)
  ci.yml                      push/PR → verify
  release.yml                 tag v* → verify → build/sign/notarize → release → bump cask
  dev-build.yml               manual fast arm64 debug DMG → prerelease → dev cask
Casks/whisper.rb              stable Homebrew cask (auto-bumped on release)
Casks/whisper-dev.rb          fast dev cask (auto-bumped by dev-build)
```

Ignore `dist/`, `node_modules/`, `src-tauri/target/`, `src-tauri/gen/`.

---

## 3. Runtime shape

```
Svelte shell (App.svelte)
  ├─ documents.ts  ── FileBackend ── files/* ── Tauri commands (Rust)
  │     └─ stores.ts (openDocs, activeIndex)
  ├─ lib/editor.ts ── CodeMirror EditorView
  │     ├─ livePreview (ViewPlugin decorations)  ← reads only state.doc/selection
  │     ├─ smoothCursor (overlay div outside .cm-cursorLayer)
  │     └─ format/taskToggle/linkClick/listEnter keymaps
  ├─ Tabs / Titlebar / Statusbar / Settings / UpdateDialog
  └─ menu events (menu-*) ── same actions as shortcuts.ts
```

One `EditorView` is reused for every tab. `documents.ts` swaps content and stores
per-tab selection/scroll. Undo history is **reset** on tab switch (known gap).

---

## 4. Task recipes

### Add or change a live-preview rule
Read: `src/editor/livePreview/index.ts`, `context.ts`, an existing inline rule and
a block rule, then `AGENTS.md` "CodeMirror rules".
- Pure rule: `(line: Line, ctx: LineContext) => PendingDeco[]`.
- Register it in the right place in `index.ts` (order matters; earlier rules claim spans).
- Never cross a newline, never `block: true` in the ViewPlugin; sort via `Decoration.set(…, true)`.
- Test in `scripts/verify-inline.mjs` or `verify-tables/lists/fences`, plus a unit test
  next to the rule (`*.test.ts`) for pure logic.

### Change the tab / document behaviour
Read: `src/app/documents.ts` (all of it), `fileBackend.ts`, `stores.ts`,
`Tabs.svelte`, then `scripts/verify-tabs.mjs` / `verify-close-guard.mjs`.
Autosave: 800ms debounce, flush on switch/close/quit, conflict blocks retries.

### Add a Tauri command
Read: `src-tauri/src/main.rs` (`generate_handler!`), `commands/file.rs` for the
pattern (typed `FileError`), `src/files/*` for the wrapper, `capabilities/default.json`
if it needs a plugin permission.
- Command names are a contract; update `AGENTS.md` if you add/rename one.
- Add a Rust unit test where the logic is testable.

### Add a menu item / shortcut
Read: `src-tauri/src/menu.rs`, `src/App.svelte` (`menuBindings`),
`src/app/shortcuts.ts`, `scripts/verify-menu.mjs`.
- Every menu id needs a forwarding arm **and** a frontend binding; the verify script
  fails on orphans. Accelerators are physical key codes (`Plus` is invalid; use `=`).

### Touch settings (fonts / theme / width / zoom)
Read: `src/settings/store.ts`, `fonts.ts`, `zoom.ts`, `measure.ts`,
`src/app/Settings.svelte`, `src/styles/tokens.css`, `verify-settings.mjs`.
- Persisted under `whisper.ui.settings.v1`, validated per field.
- Theme uses `data-theme` on `<html>`; system = attribute removed.

### Work on the caret
Read: `src/editor/cursor/smoothCursor.ts` + `caret.css`, `verify-cursor.mjs`,
`verify-blink.mjs`. Geometry is 2px, square, white in dark; blink modes
smooth/hard/off; reduced motion static. Never use `coordsAtPos` outside `requestMeasure`.

### Tables
Read: `blocks/tables.ts`, `src/styles/widgets.css` (table section), `verify-tables.mjs`.
Rows are one visual line; cells wrap internally; separators are background gradients
measured after layout; active row stays raw.

### Release / packaging
Read: `.github/workflows/release.yml`, `scripts/release/*.sh`, `Casks/*`,
`README.md`. Never tag to test. Use `npm run build:dev` locally, or dispatch
**Dev build** for a Homebrew dev DMG.

---

## 5. Run and verify

```bash
npm run dev                 # browser at :1420 (fastest UI loop)
npm run dev:app             # native Tauri window with HMR
npm run build:dev           # fast debug .app (host arch, no LTO, no type check)
npm run build:dev -- --dmg  # debug DMG for packaged/Gatekeeper tests
npm run check               # svelte-check
npm run test:run            # Vitest unit tests
npm run verify              # production smoke + every Playwright suite (~90s)
cargo check --manifest-path src-tauri/Cargo.toml
cargo test  --manifest-path src-tauri/Cargo.toml
```

A change is done only when `check`, `test:run`, `verify`, and the relevant
`cargo check`/`cargo test` pass. See `AGENTS.md` for ownership and delegation.

---

## 6. Gotchas that cost time

- **macOS modifier in tests**: CodeMirror `Mod` is `Cmd` on macOS, `Ctrl` elsewhere.
  Use `MOD` from `scripts/lib/harness.mjs`; never hard-code `Control+...`.
- **Virtualization**: the editor only renders the viewport. Tests must read the
  store (`editorText()`) or scroll (`renderedDoc`, `scrollToLine`) — never count all
  `.cm-line` nodes and assume the document is rendered.
- **Fonts differ across OSes**: don't assert pixel-perfect text metrics without
  tolerance; macOS serif digits are proportional.
- **`isTauri()` is only for `src/files/*`**; the shell uses `FileBackend.available`.
- **Conflicts are typed**: `FileError { kind: 'conflict' | 'io', message }`; don't
  string-match error text.
- **Version** must match in three files; the release and cask checks enforce it.
- **Undo history** resets on tab switch — do not assume it.
- **Ad-hoc signature**: packaged builds need one-time Open Anyway until Developer ID
  secrets are configured. Homebrew installs are quarantined too.
- **CSP is real** in packaged builds; adding a remote fetch needs a `connect-src`
  change (or do it in Rust, like the update check).

---

## 7. Current status / where to help

See `TODO.md`. Highest-value open items:
1. Per-tab undo (store one `EditorState` per document; removes the reset)
2. Outline sidebar with heading jump (`sidebarVisible` store exists, unused)
3. Remote-images opt-in (currently https images load automatically)
4. Footnotes / definition lists / abbreviations / `::: container`
5. Windows + Linux builds
