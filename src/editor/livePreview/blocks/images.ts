import { type Line } from '@codemirror/state';
import { Decoration, WidgetType } from '@codemirror/view';
import {
  IMAGE_RE,
  claimSpan,
  findImageSource,
  matchStart,
  overlapsClaimed,
  type LineContext,
  type PendingDeco
} from '../context';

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

/** Images: the whole `![alt](src)` becomes an inline image widget. */
export function buildImages(line: Line, ctx: LineContext): PendingDeco[] {
  const out: PendingDeco[] = [];

  for (const m of line.text.matchAll(IMAGE_RE)) {
    const start = matchStart(line, m);
    const end = start + m[0].length;
    if (overlapsClaimed(ctx, start, end)) continue;

    const src = findImageSource(m[2]);
    if (!src) {
      // Empty destination: leave the source visible so nothing silently
      // disappears, but claim it so the link rule does not re-render it.
      claimSpan(ctx, start, end);
      continue;
    }

    let resolved = src;
    try {
      resolved = ctx.resolveImage(src);
    } catch {
      resolved = '';
    }

    out.push({
      from: start,
      to: end,
      deco: resolved
        ? Decoration.replace({
            widget: new ImageWidget(resolved, m[1])
          })
        : Decoration.replace({})
    });
    claimSpan(ctx, start, end);
  }

  return out;
}
