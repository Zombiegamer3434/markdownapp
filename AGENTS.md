# AGENTS.md — Whisper

A lightweight, Typora-like markdown editor. Tauri 2 (Rust) + Svelte 5 + CodeMirror 6.

**Read this before touching code.** It exists so multiple agents can work in parallel
without editing the same files.

## Working agreement: delegate implementation

Anything that needs more than a single small edit goes to a sub-agent with an
explicit file-ownership list, then is verified and committed by the orchestrator.

- Small, low-risk edits (a comment, a one-line style/typo fix, a doc touch-up) may
  be made directly by the orchestrator.
- Anything multi-file, behavioural, or likely to need several rounds of iteration —
  features, bug hunts, refactors, test work — is delegated. Do not iterate on a fix
  locally after the first attempt fails; hand it to an agent with the failing evidence.
- One owner per file per wave. Disjoint slices run in parallel; anything touching a
  shared hub (`App.svelte`, `src/lib/editor.ts`, `src/styles/editor.css`) runs alone
  or is wired by a single designated agent.
- Sub-agents must state what they changed, what they ran, and what they could not
  verify. A wave is done only when `npm run check`, `npm run build`, the relevant
  `scripts/verify-*.mjs`, and `cargo check` pass.
- The orchestrator may run read-only commands (grep, git status, verify scripts,
  `cargo check`) and make the commit.

## Motion and feel

Whisper should feel animated, not snappy — a Microsoft Word-like continuity. Every
visual state change gets an eased transition; nothing appears, disappears or resizes
by snapping.

- UI transitions 140–260ms with a cubic ease-in-out (`cubic-bezier(0.65, 0, 0.35, 1)`
  or Svelte's `cubicInOut`). Micro-interactions 120–180ms.
- Prefer `transform`/`opacity`. Animate height/width only when the layout genuinely
  changes (tabs, panels) and always with easing.
- Tabs animate on open, close, reorder and activation; closing one must not make the
  remaining tabs jump.
- Panels and dialogs (settings, search, prompts) fade in with a slight scale/slide.
- Formatting chrome (marker hide/reveal, emphasis) should animate toward a Word-like
  feel later, without ever moving the caret or reflowing the line mid-typing.
- Every animation is interruptible, never blocks input, and is disabled under
  `prefers-reduced-motion: reduce`.
- Tests must assert the reduced-motion path, and must wait for transitions to settle
  instead of assuming synchronous DOM changes.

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
- Tauri commands: `open_file`, `save_file`, `rename_file`, `quit_app`,
  `take_pending_file`, `check_latest_release`, `homebrew_status`,
  `homebrew_upgrade`.
- Events: `menu-new`, `menu-new-tab`, `menu-open`, `menu-save`, `menu-save-as`,
  `menu-close-tab`, `menu-find`, `menu-find-next`, `menu-find-prev`,
  `menu-heading-1` … `menu-heading-6`, `menu-paragraph`, `menu-bold`,
  `menu-italic`, `menu-strike`, `menu-code`, `menu-link`, `menu-zoom-in`,
  `menu-zoom-out`, `menu-zoom-reset`, `menu-focus`, `menu-reload`,
  `menu-settings`, `menu-check-updates`, `menu-github`, `menu-markdown-help`,
  `menu-quit`, `quit-requested`, `open-path`.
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
