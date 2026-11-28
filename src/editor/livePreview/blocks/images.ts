import { type Line } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import {
  IMAGE_RE,
  IMAGE_REF_RE,
  claimSpan,
  findImageSource,
  isEscaped,
  overlapsClaimed,
  resolveReference,
  type LineContext,
  type PendingDeco
} from '../context';

class ImageWidget extends WidgetType {
  constructor(
    readonly src: string,
    readonly alt: string,
    readonly title: string
  ) {
    super();
  }

  eq(other: ImageWidget): boolean {
    return (
      other.src === this.src &&
      other.alt === this.alt &&
      other.title === this.title
    );
  }

  toDOM(): HTMLElement {
    const wrap = document.createElement('span');
    wrap.className = 'ty-image';

    const img = document.createElement('img');
    img.src = this.src;
    img.alt = this.alt;
    if (this.title) img.title = this.title;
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

function imageDeco(
  ctx: LineContext,
  src: string,
  alt: string,
  title: string,
  from: number,
  to: number
): PendingDeco[] {
  let resolved = src;
  try {
    resolved = ctx.resolveImage(src);
  } catch {
    resolved = '';
  }

  return [
    {
      from,
      to,
      deco: resolved
        ? Decoration.replace({
            widget: new ImageWidget(resolved, alt, title)
          })
        : Decoration.replace({})
    }
  ];
}

/**
 * Images: `![alt](src "title")` and `![alt][id]` become inline widgets. The
 * title is never rendered as text — it lives on the `<img title>` attribute.
 */
export function buildImages(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  // Inline images first; a reference image can't also match this pattern.
  for (const m of line.text.matchAll(IMAGE_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    // `\![alt](src)` is literal text, not an image.
    if (isEscaped(ctx, start)) continue;
    if (overlapsClaimed(ctx, start, end, ['escape'])) continue;

    const src = findImageSource(m[2]);
    if (!src) {
      // Empty destination: leave the source visible so nothing silently
      // disappears, but claim it so the link rule does not re-render it.
      claimSpan(ctx, start, end, 'image');
      continue;
    }

    out.push(...imageDeco(ctx, src, m[1], imageTitle(m[2]), start, end));
    claimSpan(ctx, start, end, 'image');
  }

  for (const m of line.text.matchAll(IMAGE_REF_RE)) {
    const start = line.from + (m.index ?? 0);
    const end = start + m[0].length;
    if (isEscaped(ctx, start)) continue;
    if (overlapsClaimed(ctx, start, end, ['escape'])) continue;

    const reference = resolveReference(ctx, m[1], m[2]);
    if (!reference) continue;

    out.push(
      ...imageDeco(
        ctx,
        reference.href,
        m[1],
        reference.title ?? '',
        start,
        end
      )
    );
    claimSpan(ctx, start, end, 'image');
  }

  return out;
}

/** Pull `"title"` / `'title'` / `(title)` out of a raw destination. */
export function imageTitle(raw: string): string {
  const match = /[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^)]*)\))[ \t]*$/.exec(raw);
  return match ? (match[1] ?? match[2] ?? match[3] ?? '') : '';
}
