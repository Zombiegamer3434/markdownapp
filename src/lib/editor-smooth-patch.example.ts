/**
 * editor-smooth-patch.example.ts
 *
 * Integration snippet for the smooth cursor. `src/lib/editor.ts` does not exist
 * in this checkout, so apply these two additions wherever the EditorView is
 * created (or copy `createEditorWithSmoothCursor` below).
 *
 * If `src/lib/editor.ts` exists, the minimal diff is:
 *
 * ```diff
 * + import { smoothCursor } from "./smoothCursor";
 * + import "./smoothCursor.css";
 * +
 *   const view = new EditorView({
 *     // ...
 * -   extensions: [/* ...existing extensions... *\/],
 * +   extensions: [/* ...existing extensions..., *\/ smoothCursor()],
 *   });
 * ```
 */

import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
// import { basicSetup } from "codemirror"; // or your own base extensions
import { smoothCursor } from "./smoothCursor";
import "./smoothCursor.css";

/** Minimal editor factory with the smooth cursor applied. */
export function createEditorWithSmoothCursor(
  parent: HTMLElement,
  doc = "",
): EditorView {
  return new EditorView({
    parent,
    state: EditorState.create({
      doc,
      extensions: [
        // basicSetup,
        smoothCursor({ durationMs: 120, blinkPauseMs: 400, teleportLines: 3 }),
      ],
    }),
  });
}
