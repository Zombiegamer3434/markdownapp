import {
  type EditorState,
  type Extension,
  type Text
} from '@codemirror/state';
import {
  Decoration,
  EditorView,
  ViewPlugin,
  WidgetType,
  type DecorationSet,
  type ViewUpdate
} from '@codemirror/view';

export interface LiveRenderOptions {
  /** Map a markdown image src (often a relative path) to a URL the webview can load. */
  resolveImage?: (src: string) => string;
}

type PendingDeco = { from: number; to: number; deco: Decoration };

/* ---- Block syntax ---- */

const HEADING_RE = /^(#{1,6})\s/;
const QUOTE_RE = /^\s*>\s?/;
const FENCE_OPEN_RE = /^( {0,3})(`{3,}|~{3,})(.*)$/;
const FENCE_CLOSE_RE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;
const HR_RE = /^ {0,3}(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/;

/* ---- List syntax ---- */

const TASK_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\](?:[ \t]+|$)/;
const BULLET_RE = /^([ \t]*)([-*+])([ \t]+)/;
const ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])([ \t]+)/;

/* ---- Inline syntax ---- */

const IMAGE_RE = /!\[([^\]]*)\]\(([^)]*)\)/g;
const LINK_RE = /\[([^\]]*)\]\([^)]*\)/g;
const INLINE_CODE_RE = /`([^`]+?)`/g;
const EMPHASIS_RE = /(\*\*|__|\*|_|~~)/g;

/* ---- Widgets ---- */

class HrWidget extends WidgetType {
  eq(): boolean {
    return true;
  }

  toDOM(): HTMLElement {
    const el = document.createElement('span');
    el.className = 'ty-hr';
    return el;
  }
}

const hrWidget = new HrWidget();

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return other.src === this.src && other.alt === this.alt;
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'ty-image';

    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    img.loading = 'lazy';
    img.decoding = 'async';
    img.draggable = false;
    img.addEventListener('error', () => {
      // Broken/unresolvable image: remove it rather than showing a broken icon.
      wrap.classList.add('ty-image-broken');
      img.remove();
    });

    wrap.appendChild(img);
    return wrap;
  }
}

/* ---- Fence tracking ---- */

interface OpenFence {
  char: string;
  length: number;
}

interface CodeLineInfo {
  first: boolean;
  last: boolean;
}

interface CodeBlocks {
  /** Fence delimiter lines (opening and closing). */
  fence: Set<number>;
  /** Ranges of content lines inside fences, keyed by line number. */
  content: Map<number, CodeLineInfo>;
}

function parseFenceOpen(text: string): OpenFence | null {
  const m = FENCE_OPEN_RE.exec(text);
  if (!m) return null;
  // Backtick fences may not contain a backtick in their info string.
  if (m[2][0] === '`' && m[3].includes('`')) return null;
  return { char: m[2][0], length: m[2].length };
}

/**
 * Walk the document once and record fence delimiters plus the first/last
 * line of each fenced block. Done ahead of the decoration pass so a block's
 * rows can all be styled consistently.
 */
function collectCodeBlocks(doc: Text): CodeBlocks {
  const fence = new Set<number>();
  const content = new Map<number, CodeLineInfo>();
  let open: OpenFence | null = null;
  let inside: number[] = [];

  const flush = (): void => {
    if (inside.length === 0) return;
    for (let i = 0; i < inside.length; i++) {
      content.set(inside[i], {
        first: i === 0,
        last: i === inside.length - 1
      });
    }
    inside = [];
  };

  for (let ln = 1; ln <= doc.lines; ln++) {
    const text = doc.line(ln).text;

    if (!open) {
      const next = parseFenceOpen(text);
      if (next) {
        open = next;
        fence.add(ln);
      }
      continue;
    }

    const close = FENCE_CLOSE_RE.exec(text);
    if (close && close[1][0] === open.char && close[1].length >= open.length) {
      fence.add(ln);
      open = null;
      flush();
    } else {
      inside.push(ln);
    }
  }

  // Unclosed fence: treat the rest of the document as code.
  flush();
  return { fence, content };
}

/* ---- Decoration building ---- */

function lineDeco(className: string, from: number, indent?: number): PendingDeco {
  const attributes =
    indent === undefined || indent === 0
      ? undefined
      : { style: `--ty-indent: ${indent}` };
  return {
    from,
    to: from,
    deco: Decoration.line({ class: className, attributes })
  };
}

function activeLineNumbers(state: EditorState): Set<number> {
  const doc = state.doc;
  const active = new Set<number>();
  for (const range of state.selection.ranges) {
    const a = doc.lineAt(range.anchor).number;
    const b = doc.lineAt(range.head).number;
    const lo = Math.min(a, b);
    const hi = Math.max(a, b);
    for (let i = lo; i <= hi; i++) active.add(i);
  }
  return active;
}

/** Cheap identity for "which lines are active", to skip needless rebuilds. */
function activeLinesKey(state: EditorState): string {
  return [...activeLineNumbers(state)].join(',');
}

function findImageSource(raw: string): string {
  // Drop an optional `"title"` / `'title'` suffix.
  return raw.trim().replace(/[ \t]+(?:"[^"]*"|'[^']*')[ \t]*$/, '').trim();
}

/**
 * Build Typora-style live-preview decorations.
 *
 * The caret's line (or every line in a multi-line selection) is always left
 * completely raw. Everything below only applies to unfocused lines:
 * - fenced code blocks collapse their fence rows and share one code surface
 * - bullet/task markers hide and render as gutter glyphs
 * - ordered markers stay, with a hanging gutter
 * - thematic breaks become block widgets
 * - images become inline widgets
 * - headings/emphasis/inline code/link chrome keep their existing treatment
 */
export function buildLiveDecorations(
  state: EditorState,
  resolveImage: (src: string) => string
): DecorationSet {
  const doc = state.doc;
  const activeLines = activeLineNumbers(state);
  const { fence, content: codeLines } = collectCodeBlocks(doc);
  const pending: PendingDeco[] = [];

  for (let ln = 1; ln <= doc.lines; ln++) {
    const line = doc.line(ln);
    const text = line.text;
    const base = line.from;
    const isActive = activeLines.has(ln);

    // Fenced code: hide both delimiter rows entirely while they are not
    // being edited. The code rows themselves get a shared line class.
    if (fence.has(ln)) {
      if (!isActive && text.length > 0) {
        pending.push(lineDeco('ty-fence', base));
        pending.push({
          from: base,
          to: line.to,
          deco: Decoration.replace({})
        });
      }
      continue;
    }

    const codeInfo = codeLines.get(ln);
    if (codeInfo) {
      if (!isActive) {
        let cls = 'ty-codeblock';
        if (codeInfo.first) cls += ' ty-codeblock-first';
        if (codeInfo.last) cls += ' ty-codeblock-last';
        pending.push(lineDeco(cls, base));
      }
      // Never run inline/block markdown over code content.
      continue;
    }

    if (!text) continue;

    // Thematic break: replace the row with an inline rule widget.
    // (`block: true` is illegal inside a ViewPlugin.)
    if (!isActive && HR_RE.test(text)) {
      pending.push({
        from: base,
        to: line.to,
        deco: Decoration.replace({ widget: hrWidget })
      });
      continue;
    }

    // ATX heading: size the line even while active (as before), hide markers
    // only when blurred.
    const heading = HEADING_RE.exec(text);
    if (heading) {
      const level = heading[1].length;
      pending.push(lineDeco(`ty-heading-${level}`, base));
    }

    // Blockquote tint (marker itself stays visible, faint via CSS).
    if (QUOTE_RE.test(text)) {
      pending.push(lineDeco('ty-quote', base));
    }

    // Active line: show raw markdown, nothing hidden beyond the heading size.
    if (isActive) continue;

    if (heading) {
      pending.push({
        from: base,
        to: base + heading[0].length,
        deco: Decoration.replace({})
      });
    }

    // Spans handled by a more specific construct. Inline hiders skip these.
    const claimed: Array<[number, number]> = [];
    const overlapsClaimed = (from: number, to: number): boolean =>
      claimed.some(([a, b]) => from < b && to > a);

    // Lists. Task items subsume bullets; ordered markers stay visible but get
    // a hanging gutter so wrapped text lines up.
    const task = TASK_RE.exec(text);
    const bullet = task ? null : BULLET_RE.exec(text);
    const ordered = task || bullet ? null : ORDERED_RE.exec(text);

    if (task) {
      const indent = task[1].length;
      const checked = task[4].toLowerCase() === 'x';
      pending.push(
        lineDeco(checked ? 'ty-task ty-task-done' : 'ty-task', base, indent)
      );
      pending.push({
        from: base,
        to: base + task[0].length,
        deco: Decoration.replace({})
      });
      claimed.push([base, base + task[0].length]);
    } else if (bullet) {
      const indent = bullet[1].length;
      pending.push(lineDeco('ty-list', base, indent));
      pending.push({
        from: base,
        to: base + bullet[0].length,
        deco: Decoration.replace({})
      });
      claimed.push([base, base + bullet[0].length]);
    } else if (ordered) {
      const indent = ordered[1].length;
      pending.push(lineDeco('ty-ordered', base, indent));
      if (indent > 0) {
        // Hide only the leading indent; the `1.` marker stays visible.
        pending.push({
          from: base,
          to: base + indent,
          deco: Decoration.replace({})
        });
        claimed.push([base, base + indent]);
      }
    }

    // Images: whole `![alt](src)` becomes an inline image widget.
    IMAGE_RE.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = IMAGE_RE.exec(text)) !== null) {
      const start = base + m.index;
      const end = start + m[0].length;
      if (overlapsClaimed(start, end)) continue;

      const src = findImageSource(m[2]);
      if (!src) {
        // Unusable image markup: hide it rather than showing raw syntax.
        pending.push({ from: start, to: end, deco: Decoration.replace({}) });
        claimed.push([start, end]);
        continue;
      }

      let resolved = src;
      try {
        resolved = resolveImage(src);
      } catch {
        resolved = '';
      }

      pending.push({
        from: start,
        to: end,
        deco: resolved
          ? Decoration.replace({
              widget: new ImageWidget(resolved, m[1])
            })
          : Decoration.replace({})
      });
      claimed.push([start, end]);
    }

    // Markdown links: [label](url) -> hide `[`, `](`, `)`, keep label.
    LINK_RE.lastIndex = 0;
    while ((m = LINK_RE.exec(text)) !== null) {
      const start = base + m.index;
      const end = start + m[0].length;
      if (overlapsClaimed(start, end)) continue;

      const full = m[0];
      const closeBracket = full.indexOf(']');
      const openParen = full.indexOf('(', closeBracket);
      if (closeBracket < 0 || openParen < 0) continue;

      pending.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
      pending.push({
        from: start + closeBracket,
        to: start + openParen + 1,
        deco: Decoration.replace({})
      });
      pending.push({
        from: end - 1,
        to: end,
        deco: Decoration.replace({})
      });
      claimed.push([start, end]);
    }

    // Inline code: `code` -> hide backticks, tint inner text.
    INLINE_CODE_RE.lastIndex = 0;
    while ((m = INLINE_CODE_RE.exec(text)) !== null) {
      const start = base + m.index;
      const end = start + m[0].length;
      if (overlapsClaimed(start, end)) continue;

      pending.push({ from: start, to: start + 1, deco: Decoration.replace({}) });
      pending.push({
        from: end - 1,
        to: end,
        deco: Decoration.replace({})
      });
      pending.push({
        from: start + 1,
        to: end - 1,
        deco: Decoration.mark({ class: 'ty-code' })
      });
      claimed.push([start, end]);
    }

    // Emphasis / strikethrough markers.
    EMPHASIS_RE.lastIndex = 0;
    while ((m = EMPHASIS_RE.exec(text)) !== null) {
      const start = base + m.index;
      const end = start + m[0].length;
      if (overlapsClaimed(start, end)) continue;
      pending.push({
        from: start,
        to: end,
        deco: Decoration.replace({})
      });
    }
  }

  // Let RangeSet sort by (from, startSide). RangeSetBuilder demands a stricter
  // order than plain (from, to), which breaks once a mark and a replace share
  // a start position.
  return Decoration.set(
    pending.map((p) => p.deco.range(p.from, p.to)),
    true
  );
}

/** Typora-style live preview; all decorations are skipped on active lines. */
export function livePreview(options: LiveRenderOptions = {}): Extension {
  const resolveImage = options.resolveImage ?? ((src: string) => src);

  return ViewPlugin.fromClass(
    class {
      decorations: DecorationSet;
      private activeKey: string;
      constructor(view: EditorView) {
        this.activeKey = activeLinesKey(view.state);
        this.decorations = buildLiveDecorations(view.state, resolveImage);
      }
      update(update: ViewUpdate): void {
        if (update.docChanged) {
          this.activeKey = activeLinesKey(update.state);
          this.decorations = buildLiveDecorations(update.state, resolveImage);
          return;
        }
        // Cursor moves inside the same line(s) produce identical decorations.
        // Rebuilding the whole document on every arrow key is the main source
        // of jank on large files, so only rebuild when the active set changes.
        if (update.selectionSet || update.viewportChanged) {
          const key = activeLinesKey(update.state);
          if (key === this.activeKey) return;
          this.activeKey = key;
          this.decorations = buildLiveDecorations(update.state, resolveImage);
        }
      }
    },
    {
      decorations: (v) => v.decorations
    }
  );
}
