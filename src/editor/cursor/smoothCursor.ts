/**
 * smoothCursor.ts
 *
 * Framework-agnostic CodeMirror 6 extension that replaces the native
 * (instantly-jumping) text caret with a smoothly gliding fake caret.
 *
 * What it does:
 *  - Hides the native caret (`caret-color: transparent` theme below).
 *  - Draws one fake caret per empty selection inside a
 *    `.cm-smooth-cursor-layer` overlay; each caret is a `.cm-cursor` div
 *    (visuals live in `smoothCursor.css` — import it once in the app bundle).
 *  - Animates with a `requestAnimationFrame` exponential-damping lerp tuned to
 *    settle in ~80–140 ms with an ease-out feel.
 *  - Holds the caret solid (blink paused) for ~400 ms after every move.
 *  - Teleports (no glide) when the caret jumps more than ~3 lines, when it
 *    reappears (refocus / empty selection), or when reduced-motion is on.
 *  - Respects `prefers-reduced-motion`: animation and blinking are disabled
 *    and the caret snaps instantly (also enforced in CSS).
 *
 * Framework-agnostic: imports only from `@codemirror/view` / `@codemirror/state`.
 * No Svelte/React/Tauri imports.
 */

import type { Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

/** Tuning knobs for {@link smoothCursor}. */
export interface SmoothCursorOptions {
  /**
   * Target glide time in milliseconds. 80–140 gives a snappy ease-out feel.
   * `0` (or reduced-motion) disables animation entirely. Default `120`.
   */
  durationMs?: number;
  /**
   * How long (ms) the caret stays solid after moving before blinking resumes.
   * macOS holds the insertion point steady while typing and resumes ~500ms
   * after the last edit. Default `500`.
   */
  blinkPauseMs?: number;
  /**
   * Blink style: `"smooth"` eases opacity in/out (~1.2s sine-like period),
   * `"hard"` is the classic 1s `steps(1)` on/off, `"off"` keeps the caret
   * permanently solid. Reduced-motion forces a solid caret regardless.
   * Default `"smooth"`.
   */
  blinkMode?: "smooth" | "hard" | "off";
  /**
   * A vertical jump larger than this many lines teleports instead of gliding
   * (e.g. click far away, go-to-line, big paste). Default `3`.
   */
  teleportLines?: number;
  /** Extra CSS class added to every fake caret. Default `""`. */
  cursorClass?: string;
}

/** Defaults + the tunable constants. Keep `smoothCursor.css` in sync (2px width). */
export const SMOOTH_CURSOR_DEFAULTS = {
  durationMs: 120,
  blinkPauseMs: 500,
  blinkMode: "smooth",
  teleportLines: 3,
  cursorClass: "",
} as const;

/** When the caret is within this distance (px) of its target it counts as settled. */
const SETTLE_PX = 0.15;
/** Guards against 0-height rects (empty lines / odd fonts). */
const MIN_CARET_HEIGHT_PX = 4;
/** Class that freezes the blink animation at full opacity (see CSS). */
const BLINK_PAUSED_CLASS = "cm-blink-paused";

/** Hides the native caret so only the animated fake caret is visible. */
const hideNativeCaret = EditorView.baseTheme({
  ".cm-content": {
    caretColor: "transparent !important",
  },
  "&.cm-focused .cm-content": {
    caretColor: "transparent !important",
  },
});

interface CursorPoint {
  left: number;
  top: number;
  height: number;
  line: number;
}

interface LiveCursor {
  el: HTMLDivElement;
  current: CursorPoint;
  target: CursorPoint;
  visible: boolean;
}

function clamp(n: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, n));
}

/**
 * Create the smooth-cursor extension.
 *
 * ```ts
 * import { smoothCursor } from "./smoothCursor";
 * import "./smoothCursor.css";
 *
 * new EditorView({
 *   parent: el,
 *   extensions: [smoothCursor({ durationMs: 120 })],
 * });
 * ```
 */
export function smoothCursor(options: SmoothCursorOptions = {}): Extension {
  const durationMs = clamp(
    options.durationMs ?? SMOOTH_CURSOR_DEFAULTS.durationMs,
    0,
    1000,
  );
  const blinkPauseMs = Math.max(
    0,
    options.blinkPauseMs ?? SMOOTH_CURSOR_DEFAULTS.blinkPauseMs,
  );
  const teleportLines = Math.max(
    0,
    Math.round(options.teleportLines ?? SMOOTH_CURSOR_DEFAULTS.teleportLines),
  );
  const blinkMode = options.blinkMode ?? SMOOTH_CURSOR_DEFAULTS.blinkMode;
  const extraClass = options.cursorClass ?? SMOOTH_CURSOR_DEFAULTS.cursorClass;

  class SmoothCursorView {
    private readonly layer: HTMLDivElement;
    private readonly scroller: HTMLElement;
    private readonly scrollerPositionTouched: boolean;
    private live: LiveCursor[] = [];
    private rafId = 0;
    private destroyed = false;
    private syncForceSnap = false;
    private lastFrame = 0;
    private blinkTimer: ReturnType<typeof setTimeout> | undefined;
    private readonly motionQuery: MediaQueryList | null;
    private readonly onMotionChange: (() => void) | null;

    constructor(view: EditorView) {
      this.scroller = view.scrollDOM;

      // The absolutely-positioned layer needs a positioned ancestor. Only
      // touch the scroller when it is `static`, and restore it on destroy.
      this.scrollerPositionTouched =
        getComputedStyle(this.scroller).position === "static";
      if (this.scrollerPositionTouched) this.scroller.style.position = "relative";

      const mq =
        typeof window !== "undefined" && typeof window.matchMedia === "function"
          ? window.matchMedia("(prefers-reduced-motion: reduce)")
          : null;
      this.motionQuery = mq;
      if (mq) {
        this.onMotionChange = () => {
          if (mq.matches) this.snapAll();
        };
        if (typeof mq.addEventListener === "function") {
          mq.addEventListener("change", this.onMotionChange);
        } else {
          // Safari < 14 fallback.
          (
            mq as unknown as { addListener: (fn: () => void) => void }
          ).addListener(this.onMotionChange);
        }
      } else {
        this.onMotionChange = null;
      }

      this.layer = document.createElement("div");
      this.layer.className = "cm-smooth-cursor-layer";
      // CSS keys the blink animation off this attribute so the mode can change
      // without touching every caret element.
      this.layer.dataset.blink = blinkMode;
      this.layer.setAttribute("aria-hidden", "true");
      this.scroller.appendChild(this.layer);

      this.syncTargetsDeferred(view, true);
    }

    update(u: ViewUpdate): void {
      if (
        u.selectionSet ||
        u.docChanged ||
        u.viewportChanged ||
        u.focusChanged ||
        u.geometryChanged
      ) {
        this.syncTargetsDeferred(u.view, false);
      }
    }

    /**
     * `create()` and `update()` run while the view is Updating, where reading
     * layout (`coordsAtPos`) throws "Reading the editor layout isn't allowed
     * during an update". `requestMeasure`'s `read` callback runs in the
     * Measuring state, which is the legal place to measure.
     */
    private syncTargetsDeferred(view: EditorView, forceSnap: boolean): void {
      this.syncForceSnap = this.syncForceSnap || forceSnap;
      if (this.destroyed) return;
      view.requestMeasure({
        key: this,
        read: (v) => {
          if (this.destroyed) return;
          const snap = this.syncForceSnap;
          this.syncForceSnap = false;
          this.syncTargets(v, snap);
        }
      });
    }

    destroy(): void {
      this.destroyed = true;
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      if (this.blinkTimer !== undefined) clearTimeout(this.blinkTimer);
      if (this.motionQuery && this.onMotionChange) {
        if (typeof this.motionQuery.removeEventListener === "function") {
          this.motionQuery.removeEventListener("change", this.onMotionChange);
        } else {
          (
            this.motionQuery as unknown as {
              removeListener: (fn: () => void) => void;
            }
          ).removeListener(this.onMotionChange);
        }
      }
      if (this.scrollerPositionTouched) this.scroller.style.position = "";
      this.layer.remove();
      this.live = [];
    }

    private animationDisabled(): boolean {
      return (
        durationMs <= 0 ||
        (this.motionQuery !== null && this.motionQuery.matches)
      );
    }

    /** Snap every caret to its target immediately (teleport / reduced-motion). */
    private snapAll(): void {
      if (this.rafId) cancelAnimationFrame(this.rafId);
      this.rafId = 0;
      for (const cursor of this.live) {
        cursor.current = { ...cursor.target };
        this.render(cursor);
      }
    }

    private syncTargets(view: EditorView, forceSnap: boolean): void {
      const sel = view.state.selection;
      const focused = view.hasFocus;
      const scrollerRect = this.scroller.getBoundingClientRect();

      let needed = 0;
      for (const range of sel.ranges) if (range.empty) needed += 1;

      while (this.live.length < needed) {
        const el = document.createElement("div");
        el.className = extraClass ? `cm-cursor ${extraClass}` : "cm-cursor";
        el.style.opacity = "0";
        this.layer.appendChild(el);
        const zero: CursorPoint = { left: 0, top: 0, height: 0, line: 1 };
        this.live.push({
          el,
          current: { ...zero },
          target: { ...zero },
          visible: false,
        });
      }
      while (this.live.length > needed) {
        const removed = this.live.pop();
        removed?.el.remove();
      }

      let i = 0;
      let wantsAnimation = false;
      let wantsBlinkPause = false;

      for (const range of sel.ranges) {
        if (!range.empty) continue; // selections keep the native highlight, no caret
        const cursor = this.live[i];
        i += 1;
        if (!cursor) continue;

        const head = range.head;
        const line = view.state.doc.lineAt(head).number;
        // Bidi-safe: prefer the forward rect, fall back to the backward one.
        const coords = view.coordsAtPos(head, 1) ?? view.coordsAtPos(head, -1);

        if (!focused || coords == null) {
          // Park hidden carets on their latest spot so showing them later
          // teleports instead of gliding in from a stale position.
          if (coords != null) {
            const parked = this.toLayerPoint(coords, scrollerRect, line);
            cursor.target = parked;
            cursor.current = { ...parked };
            this.render(cursor);
          }
          cursor.visible = false;
          cursor.el.style.opacity = "0";
          continue;
        }

        const target = this.toLayerPoint(coords, scrollerRect, line);
        const wasVisible = cursor.visible;
        const jumped = Math.abs(target.line - cursor.target.line) > teleportLines;
        const moved =
          Math.abs(target.left - cursor.target.left) > SETTLE_PX ||
          Math.abs(target.top - cursor.target.top) > SETTLE_PX ||
          Math.abs(target.height - cursor.target.height) > 0.5 ||
          target.line !== cursor.target.line;

        cursor.target = target;
        cursor.visible = true;
        cursor.el.style.opacity = "";

        // Never glide while an IME is composing: the caret must track the
        // candidate window exactly, lag reads as broken input.
        if (forceSnap || view.composing || this.animationDisabled() || jumped || !wasVisible) {
          cursor.current = { ...target };
          this.render(cursor);
        } else if (moved) {
          wantsAnimation = true;
        } else {
          this.render(cursor);
        }

        if (moved || jumped || !wasVisible) wantsBlinkPause = true;
      }

      if (wantsBlinkPause) this.pauseBlink();
      if (wantsAnimation && !this.animationDisabled()) this.kick();
    }

    private toLayerPoint(
      coords: { left: number; top: number; bottom: number },
      scrollerRect: DOMRect,
      line: number,
    ): CursorPoint {
      // Client coords -> scroller content coords. `clientLeft/Top` subtract the
      // scroller border; adding the scroll offsets keeps the caret glued to the
      // text while scrolling (the layer is a child of the scroll container).
      return {
        left:
          coords.left -
          scrollerRect.left -
          this.scroller.clientLeft +
          this.scroller.scrollLeft,
        top:
          coords.top -
          scrollerRect.top -
          this.scroller.clientTop +
          this.scroller.scrollTop,
        height: Math.max(MIN_CARET_HEIGHT_PX, coords.bottom - coords.top),
        line,
      };
    }

    /** Hold every visible caret solid, then let the CSS blink resume. */
    private pauseBlink(): void {
      if (blinkPauseMs <= 0 || this.animationDisabled()) return;
      for (const cursor of this.live) {
        if (cursor.visible) cursor.el.classList.add(BLINK_PAUSED_CLASS);
      }
      if (this.blinkTimer !== undefined) clearTimeout(this.blinkTimer);
      this.blinkTimer = setTimeout(() => {
        for (const cursor of this.live) {
          cursor.el.classList.remove(BLINK_PAUSED_CLASS);
        }
        this.blinkTimer = undefined;
      }, blinkPauseMs);
    }

    private kick(): void {
      if (this.rafId) return;
      this.lastFrame = performance.now();
      this.rafId = requestAnimationFrame((now) => this.tick(now));
    }

    private tick(now: number): void {
      this.rafId = 0;
      const dt = clamp(now - this.lastFrame, 0, 64);
      this.lastFrame = now;
      // Exponential damping: `tau = duration / 4` settles (~98%) in `duration`,
      // with a fast start and gentle landing (ease-out feel).
      const tau = Math.max(8, durationMs / 4);
      const k = 1 - Math.exp(-dt / tau);

      let moving = false;
      for (const cursor of this.live) {
        if (!cursor.visible) continue;
        const c = cursor.current;
        const t = cursor.target;
        c.left += (t.left - c.left) * k;
        c.top += (t.top - c.top) * k;
        c.height += (t.height - c.height) * k;
        if (
          Math.abs(t.left - c.left) > SETTLE_PX ||
          Math.abs(t.top - c.top) > SETTLE_PX ||
          Math.abs(t.height - c.height) > 0.5
        ) {
          moving = true;
        } else {
          cursor.current = { ...t };
        }
        this.render(cursor);
      }

      if (moving && !this.animationDisabled()) {
        this.rafId = requestAnimationFrame((n) => this.tick(n));
      }
    }

    private render(cursor: LiveCursor): void {
      const { left, top, height } = cursor.current;
      cursor.el.style.transform = `translate3d(${left.toFixed(2)}px, ${top.toFixed(2)}px, 0)`;
      cursor.el.style.height = `${height.toFixed(1)}px`;
    }
  }

  return [
    hideNativeCaret,
    // `classList.add()` on view.dom does not survive: CodeMirror rewrites the
    // editor root's class attribute from a facet on every update. Declaring it
    // as an editor attribute makes it part of that attribute set instead.
    EditorView.editorAttributes.of({ class: "cm-smooth-cursor-active" }),
    ViewPlugin.fromClass(SmoothCursorView)
  ];
}
