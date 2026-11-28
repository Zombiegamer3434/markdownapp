# AGENTS.md — Whisper

A lightweight, Typora-like markdown editor. Tauri 2 (Rust) + Svelte 5 + CodeMirror 6.

**Read this before touching code.** It exists so multiple agents can work in parallel
without editing the same files.

## Verify before you claim done

```bash
npm run check                 # svelte-check, must be 0 errors
npm run build                 # production bundle
cargo check --manifest-path src-tauri/Cargo.toml
npm run dev &                 # then:
node scripts/verify-cursor.mjs   # must print RESULT: PASS
```

Never ship a change that only passes `npm run build`; runtime errors (plugin crashes,
blank editor) only show up in the headless check.

## Ownership map

One owner per directory. Do not edit files outside your assigned directory; if a
cross-cutting change is needed, edit only the single import/usage line and say so.

| Path | Contains | Rule |
|---|---|---|
| `src/editor/` | CodeMirror setup, extensions, cursor | Editor internals only. No Svelte, no Tauri. |
| `src/editor/livePreview/` | Live-preview rules | One rule per file, pure functions. |
| `src/editor/cursor/` | Smooth caret | Self-contained; no app imports. |
| `src/app/` | Svelte shell + stores | UI state only. No CM or fs logic. |
| `src/files/` | Tauri dialogs / invoke / open-with | All OS access lives here. |
| `src/styles/` | Global CSS | No component-local rules. |
| `src-tauri/src/` | Rust commands, menu, run events | Thin; no UI logic. |
| `scripts/` | Headless Playwright checks | One script per feature area. |

## Contracts (do not break)

- `livePreview(options)` returns a CM `Extension`; `LiveRenderOptions.resolveImage`.
- Cursor: `smoothCursor(options)`; CSS classes `.cm-smooth-cursor-layer`,
  `.cm-smooth-cursor-active`, `.cm-blink-paused`.
- Tauri commands: `open_file`, `save_file`, `take_pending_file`.
- Events: `menu-open`, `menu-save`, `menu-save-as`, `menu-reload`, `open-path`.
- Store names in `src/app/stores.ts` are the public API for the shell.

## CodeMirror rules learned the hard way

- `ViewPlugin` decorations may NOT use `block: true` or cross a newline. Use a
  `StateField` for block widgets.
- Never call `coordsAtPos` in a plugin constructor/update; use
  `view.requestMeasure({ key, read })`.
- `.cm-cursor` is `display:none` in CM's base theme; custom carets need
  `display:block` and must live outside `.cm-cursorLayer`.
- CM rewrites the editor root's `class` attribute from a facet — use
  `EditorView.editorAttributes.of({ class })`, not `classList.add`.
- Add decorations with `Decoration.set(ranges, true)`; `RangeSetBuilder` requires a
  stricter sort than (from, to).

## Style

- TypeScript strict, no `any`, no new deps without a reason.
- Svelte 5 runes/legacy syntax as already used in the file you edit; don't convert.
- Keep functions under ~100 lines; extract to the owning directory rather than growing `index.ts`.
- Comments explain *why*, not *what*.
