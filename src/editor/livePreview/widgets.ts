import { WidgetType } from '@codemirror/view';

/**
 * A minimal text-bearing widget for rules that rewrite source text into a
 * different character (`(c)` → ©, `...` → …, `:smile:` → 😄).
 *
 * Widgets are used instead of replacing decorations with text because
 * CodeMirror has no text-replacement decoration; the DOM node's `textContent`
 * is what the rest of the app (and the headless checks) reads.
 */
export class TextWidget extends WidgetType {
  constructor(
    readonly text: string,
    readonly className?: string
  ) {
    super();
  }

  eq(other: TextWidget): boolean {
    return other.text === this.text && other.className === this.className;
  }

  toDOM(): HTMLElement {
    const span = document.createElement('span');
    if (this.className) span.className = this.className;
    span.textContent = this.text;
    return span;
  }

  ignoreEvent(): boolean {
    return true;
  }
}
