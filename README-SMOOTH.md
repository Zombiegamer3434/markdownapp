# Smooth cursor (CodeMirror 6)

A framework-agnostic CodeMirror 6 extension that replaces the natively jumping
text caret with a smoothly gliding fake caret.

## Files

| File | Purpose |
| ---- | ------- |
| `src/lib/smoothCursor.ts` | The extension. Imports only `@codemirror/view` / `@codemirror/state`. |
| `src/lib/smoothCursor.css` | Caret visuals: 2px width, border-radius, `cm-blink` keyframes, reduced-motion guard. |
| `src/lib/editor-smooth-patch.example.ts` | Copy/paste integration snippet (`src/lib/editor.ts` doesn't exist in this checkout; if you add one, apply the same two lines there). |

## Setup

```bash
npm i @codemirror/view @codemirror/state
```

```ts
import { smoothCursor } from "./smoothCursor";
import "./smoothCursor.css";

new EditorView({
  parent: el,
  extensions: [smoothCursor({ durationMs: 120 })],
});
```

## How it works

1. **Hide the native caret** — a `baseTheme` sets `caret-color: transparent`
   (also on `.cm-focused`) so only the fake caret is visible.
2. **Fake caret layer** — a `ViewPlugin` appends a `.cm-smooth-cursor-layer`
   overlay to `view.scrollDOM` (positioned `relative` only if it was `static`,
   restored on destroy). One `.cm-cursor` div is kept per empty selection
   range; non-empty selections keep the native highlight and get no caret;
   carets hide when the editor blurs (`opacity: 0`).
3. **RAF lerp spring** — each frame moves the rendered point toward its target
   with exponential damping, `k = 1 - e^(-dt / tau)`, `tau = duration / 4`,
   which settles (~98%) in `duration` ms: fast start, gentle landing
   (ease-out feel). Only one rAF loop runs, only while unsettled. Positioning
   uses `view.coordsAtPos(head)` (forward rect, backward fallback for bidi)
   converted to scroller-content coords, so the caret stays glued while
   scrolling with no extra listeners.
4. **Blink pause** — after every move the plugin adds `.cm-blink-paused`
   (solid, `animation: none`) and removes it after `blinkPauseMs` (500ms),
   so typing never strobes.
5. **Teleport** — jumps of more than `teleportLines` (3) lines snap instantly
   instead of gliding (far click, go-to-line, big paste). Reappearing carets
   (refocus, selection becoming empty) and hidden/parked carets also snap.
6. **Reduced motion** — `matchMedia("(prefers-reduced-motion: reduce)")` (live
   listener): animation is skipped, everything snaps, and the CSS media query
   kills the blink/transition too.

## Tuning constants

| Knob | Default | Where | Notes |
| ---- | ------- | ----- | ----- |
| `durationMs` | `120` | `smoothCursor({ durationMs })` | Glide time. 80–140 feels snappy; `0` disables. |
| `blinkPauseMs` | `500` | `smoothCursor({ blinkPauseMs })` | Solid hold after moves. `0` disables the pause. |
| `teleportLines` | `3` | `smoothCursor({ teleportLines })` | Larger vertical jumps snap. |
| `cursorClass` | `""` | `smoothCursor({ cursorClass })` | Extra class per caret for theming. |
| caret width / radius | `2px` / `1px` | `smoothCursor.css` | Keep the TS comment in sync if changed. |
| `SETTLE_PX` | `0.15` | `smoothCursor.ts` | Snap threshold; smaller = longer tail. |
| `MIN_CARET_HEIGHT_PX` | `4` | `smoothCursor.ts` | Guards 0-height rects. |
| `--smooth-cursor-color` | `currentColor` | CSS var | Override per theme, e.g. `.cm-editor { --smooth-cursor-color: #7dd3fc; }`. |

Damping math: `tau = duration / 4` → after `duration` ms the remaining distance
is `e^-4 ≈ 2%`. Lower `tau` = snappier start, higher = floatier.

## Why no CSS `transition` on `transform`

`transform` is written every animation frame from TypeScript. A CSS transform
transition would fight the rAF loop (each frame's update re-triggers it,
roughly doubling the glide). So transforms are JS-owned; CSS owns only
`opacity` (focus fade) and the `cm-blink` keyframes.

## Framework-agnostic notes

No Svelte/React/Tauri imports; works anywhere `EditorView` works. Multi-cursor
(one `.cm-cursor` per empty range) works out of the box. Cleanup (rAF, timers,
media-query listener, layer node, scroller style) all happens in `destroy()`.

## Verify

```bash
ls -R src/lib
```
