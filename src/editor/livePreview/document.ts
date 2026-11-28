import { type Text } from '@codemirror/state';
import {
  normalizeReferenceKey,
  type LinkReference
} from './context';

/**
 * Document-level link reference definitions.
 *
 * `[id]: https://example.com "Title"` defines a target for `[text][id]` and
 * `![alt][id]` anywhere in the document, so these have to be collected once
 * per rebuild — same reason fences are. Re-scanning inside every line rule
 * would be quadratic and would need the whole `Text` in each rule.
 */
export interface DocumentReferences {
  byKey: Map<string, LinkReference>;
  /** Line number -> normalized key, so definition rows can be hidden. */
  lineKeys: Map<number, string>;
}

const DEFINITION_RE =
  /^ {0,3}\[([^\]\n]+)\]:[ \t]*(?:<([^<>\n]*)>|(\S+))(?:[ \t]+(?:"([^"]*)"|'([^']*)'|\(([^()]*)\)))?[ \t]*$/;

/** Footnote defs (`[^first]: …`) are a different plugin; leave them alone. */
const FOOTNOTE_KEY_RE = /^\^/;

export function collectReferences(
  doc: Text,
  isCodeLine: (lineNumber: number) => boolean
): DocumentReferences {
  const byKey = new Map<string, LinkReference>();
  const lineKeys = new Map<number, string>();

  for (let ln = 1; ln <= doc.lines; ln++) {
    if (isCodeLine(ln)) continue;
    const text = doc.line(ln).text;
    if (!text.includes(']:')) continue;

    const match = DEFINITION_RE.exec(text);
    if (!match) continue;

    const rawKey = match[1];
    if (FOOTNOTE_KEY_RE.test(rawKey)) continue;

    const key = normalizeReferenceKey(rawKey);
    if (key === '') continue;

    const href = (match[2] ?? match[3] ?? '').trim();
    if (href === '') continue;

    const title = match[4] ?? match[5] ?? match[6];
    // Like CommonMark, the first definition of an id wins — but every
    // definition row is syntax and must be hidden from body text.
    if (!byKey.has(key)) {
      byKey.set(key, title === undefined ? { href } : { href, title });
    }
    lineKeys.set(ln, key);
  }

  return { byKey, lineKeys };
}
