# Whisper — feature backlog

Status as of v0.3.0 (shipped) plus the post-tag work in progress.
Tick items only when the behaviour is covered by a `scripts/verify-*.mjs` check.

## In flight (agents working)

- [ ] Enter on an empty nested list item de-nests one level; on an outermost item it exits the list
- [ ] Numbered-list markers align with bullet/checkbox gutters at every nesting level and digit width
- [ ] List glyph sizing: bullets, numbers and checkboxes match the body text size
- [ ] Rounded checkbox with a smooth tick animation (CSS-drawn tick for now; swap in the real SVG when supplied)

## Typography and appearance

- [ ] Font picker: body and heading family, chosen from system stacks plus installed families
- [ ] Settings UI (font, zoom, theme) — `theme` is persisted today but no CSS `[data-theme]` rule reads it
- [ ] Tune body line-height (now a real 1.75; may read airy at 16px)
- [ ] Optional monospace code font picker

## Editing basics

- [ ] Per-tab undo history (currently reset on tab switch — documented limitation)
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

- [ ] Outline sidebar with heading jump (`sidebarVisible` store exists, unused)
- [ ] Tab keyboard navigation (Ctrl+Tab, arrow keys in the tab strip)

## Output

- [ ] Print / export PDF with print CSS
- [ ] Image paste and drag-drop into an attachments folder
- [ ] Copy as HTML

## Platform and release

- [ ] Windows and Linux builds
- [ ] Notarized macOS build (removes the right-click-to-open first launch)
- [ ] Auto-updater
- [ ] Single-instance guard (second `Open With` should focus the running app)
- [ ] Restrictive CSP (currently `null`)
- [ ] Guard Dock → Quit and OS logout (needs an `NSApplicationDelegate` override; Cmd+Q is already guarded)

## Tests and tooling

- [ ] Fix `verify-format.mjs` timing flake under parallel Playwright load
- [ ] Pin setext-vs-`---` behaviour (decided: thematic break, no setext) — already asserted, keep it
- [ ] Add a markdown round-trip fixture set (open → save → byte-identical)

## Explicitly not planned

Math/Mermaid/footnotes/frontmatter rendering, plugins, sync, backlinks/graph,
multi-window, Pandoc export, full WYSIWYG table grid. These are what the
"lightweight" promise trades away.
