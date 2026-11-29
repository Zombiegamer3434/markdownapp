# Whisper — feature backlog

Status as of v0.3.6 (shipped).
Tick items only when the behaviour is covered by a `scripts/verify-*.mjs` check.

## Already working

**Editor and live preview**
- [x] Typora-style preview: headings, bold/italic, strikethrough, inline code (single and double backticks), links, quotes (including `>>`), bullet/ordered/task lists, fenced code blocks, horizontal rules, images, GFM tables
- [x] Links render label-only; plain click opens, `Alt`+click keeps the caret
- [x] Tables: per-column `ch` widths so rows align, `:--:`/`--:`/`---` alignment, collapsed delimiter row, fenced tables ignored
- [x] Task lists with clickable gutter checkbox and `Cmd+Enter` toggle
- [x] Checkboxes are rounded `1em` boxes with an animated tick (accent fill + 40ms lead, 180ms ease); bullets and ordered digits match the text size
- [x] Active line shows raw markdown; everything else previews
- [x] Inline markdown renders inside GFM table cells (markers hidden, links clickable, cells never split)
- [x] markdown-it demo compatibility: typographer, autolinks, reference links/images, entities, escapes, hard/soft breaks, sanitized inline HTML, emoji, sub/sup/ins/mark, indented code
- [x] List continuation on Enter, empty-item exit, Tab/Shift+Tab indentation (`indentWithTab`)
- [x] Enter on an empty nested item de-nests one level; outermost items exit the list; `- ` inside a fence stays literal
- [x] Ordered markers reserve a fixed marker column so `1.`, `10.` and the caret's raw line share the same content x
- [x] Markdown formatting shortcuts: `Cmd+B/I/E`, `Cmd+Shift+X` (strike), `Cmd+K` (link), toggle-aware and multi-line safe
- [x] Emphasis/underscore pairing follows flanking rules (`my_file_name.md`, `2 * 3 * 4` stay literal)
- [x] Smooth caret: glide animation, `smooth`/`hard`/`off` blink, type-pause, reduced-motion safe

**Find, navigation, appearance**
- [x] Find/replace panel (`Cmd+F`), find next/previous (`Cmd+G`, `Cmd+Shift+G`), styled to the app tokens
- [x] Zoom `Cmd+=` / `Cmd+-` / `Cmd+0`, Ctrl-wheel and pinch, persisted, statusbar readout
- [x] Settings panel (gear, `Cmd+,`, View → Settings) with font, zoom, width and theme controls
- [x] Body / heading / code font pickers with a curated macOS catalogue, custom family field, persisted
- [x] System / Light / Dark theme, overriding `prefers-color-scheme` via `data-theme`
- [x] Adjustable text width in px (default 720, 320–1600): the column is exactly that wide and centred, leftover space split evenly
- [x] Serif body with sans headings and hairline rules under `h1`/`h2`
- [x] Focus mode (dims all but the active line), word/char counts
- [x] Motion: tabs fly in/out with flip, panels scale/fade, all reduced-motion aware
- [x] Check for Updates (`Cmd+U`) with Homebrew upgrade, install command and release link
- [x] In-repo Homebrew cask, bumped automatically after each release
- [x] Mission Control fix: opaque window instead of `transparent: true`
- [x] Visible new-tab `+` button; new tabs are empty and save with `Cmd+S`
- [x] Native macOS menu bar: Whisper, File, Edit, Format, View, Window, Help with working actions
- [x] Native save prompts for unsaved work (close tab, quit, reload, window close)

**Documents and shell**
- [x] Multi-document tabs with stable ids, dirty dots, middle-click close, `Cmd+W`, `Cmd+Shift+[` / `]`
- [x] New tab `Cmd+N` / `Cmd+T`
- [x] Open / Save / Save As via native dialogs, per-tab caret and scroll restore
- [x] 800ms autosave with flush on tab switch and on quit
- [x] Save-As collision guard: refuses to write over a path already open in another tab
- [x] Quit guard: flushes pending writes, prompts for unsaved untitled docs; `Cmd+Q` and Reload are guarded
- [x] Open/save/autosave failures surface in the statusbar instead of only the console
- [x] Atomic saves (temp + fsync + rename), mtime conflict detection, CRLF preserved per document
- [x] Rename from a tab (double-click / F2), same-folder disk rename with collision checks
- [x] Native macOS menus: File (New, New Tab, Open, Save, Save As, Close Tab, Quit), Edit roles, Find, Zoom, View
- [x] `.md`/`.markdown`/`.mdown`/`.mkd`/`.mdwn` file associations, double-click and Open With, cold-start file
- [x] Settings persistence with migration from the pre-rename `bare.ui.settings.v1` key

**Packaging and quality**
- [x] Universal macOS DMG (Apple Silicon + Intel) built by GitHub Actions, stable `Whisper.dmg` asset
- [x] App icon: "B · Upstroke" — warm paper tile with the fading `w` (`src-tauri/icons/whisper-icon.svg`, full platform set generated with `tauri icon`)
- [x] Headless regression suite: cursor, blink, format, tabs, tables, inline, fences, links, find, close guard, lists, tasks, settings
- [x] `npm run check`, `npm run build`, `cargo check`, `cargo test` clean
- [x] Unit tests (Vitest) for pure modules; shared Playwright harness
- [x] FileBackend + documents.ts: shell no longer touches Tauri APIs directly
- [x] Rename cannot clobber, saves preserve permissions/symlinks, typed conflict errors
- [x] Release gated on verification; signature checks; notarization-ready scripts
- [x] Fast dev channel: manual arm64 debug workflow + `whisper-dev` Homebrew cask
- [x] Verify suite works at any viewport height and uses Cmd on macOS (CI parity)
- [x] CI on push/PR; `npm run verify` boots its own preview server and runs all suites
- [x] Restrictive CSP (prod + dev), unused fs plugin removed, version-consistency check in CI/release
- [x] Release workflow: conditional Developer ID signing + notarization/staple for app and DMG, signature verification, accurate install notes

## Next

- [ ] Outline sidebar with heading jump (`sidebarVisible` store exists, unused)
- [ ] Per-tab undo history (currently reset on tab switch) — note: an external audit assumed this was already done; it is not

## Typography and appearance

- [ ] Tune body line-height (now a real 1.75; may read airy at 16px)
- [ ] Animate bold/italic emphasis toward Word (marker hide/reveal) without moving the caret or reflowing the line

## Markdown gaps

- [ ] Footnotes, definition lists, abbreviations, `::: container` blocks (markdown-it plugins)
- [ ] Clickable bare autolinks (they carry `.ty-link` but the click handler only resolves `[label](url)`)
- [ ] Inline markdown inside link labels

## Editing basics

- [ ] Heading shortcuts `Cmd+1…6` and `Cmd+0` to clear
- [ ] Tab/Shift+Tab inside lists nests and outdents items (Tab currently only indents)
- [ ] Source / preview mode toggle (`Cmd+/`)
- [ ] Spellcheck toggle (CodeMirror forces `spellcheck=false` today)
- [ ] Drag a `.md` file onto the window to open it
- [ ] Recent files and "reopen closed tab" (`Cmd+Shift+T`)

## Files and safety

- [ ] Detect external file changes instead of letting autosave overwrite them
- [ ] Session restore: reopen the same tabs after quit
- [ ] Untitled recovery: sidecar backup so a crash cannot lose a blank buffer
- [ ] Multi-file cold start (only the first OS-opened path is kept)
- [ ] Image destination with parentheses (`IMAGE_RE` uses `[^)]*`)
- [ ] Surface a version/About panel

## Navigation and layout

- [ ] Tab keyboard navigation (Ctrl+Tab, arrow keys in the tab strip)

## Output

- [ ] Print / export PDF with print CSS
- [ ] Image paste and drag-drop into an attachments folder
- [ ] Copy as HTML

## Platform and release

- [ ] Re-check the window in Mission Control on macOS 26 after dropping `transparent` (Linux CI cannot reproduce the snapshot bug)
- [ ] Windows and Linux builds
- [ ] Switch the release runner off `macos-15-intel` to an arm64 runner with both targets; GitHub is phasing out Intel macOS runners
- [ ] Notarized macOS build (removes the right-click-to-open first launch)
- [ ] Release workflow: after the DMG is published, run `node scripts/bump-cask.mjs --version <version> --dmg out/Whisper.dmg` and commit `Casks/whisper.rb` back to main
- [ ] Auto-updater
- [ ] Single-instance guard (second `Open With` should focus the running app)
- [ ] Restrictive CSP (currently `null`)
- [ ] Guard Dock → Quit and OS logout (needs an `NSApplicationDelegate` override; Cmd+Q is already guarded)

## Tests and tooling

- [x] Fix `verify-format.mjs` timing flake under parallel Playwright load
- [ ] Dev-channel coverage: `verify-cask.mjs` only checks `Casks/whisper.rb`, so add a check that `scripts/write-dev-cask.mjs` round-trips and `Casks/whisper-dev.rb` stays valid Ruby
- [ ] Pin setext-vs-`---` behaviour (decided: thematic break, no setext) — already asserted, keep it
- [ ] Add a markdown round-trip fixture set (open → save → byte-identical)

## Explicitly not planned

Math/Mermaid/footnotes/frontmatter rendering, plugins, sync, backlinks/graph,
multi-window, Pandoc export, full WYSIWYG table grid. These are what the
"lightweight" promise trades away.
