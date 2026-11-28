/** Line-ending rules for round-tripping a file through CodeMirror. */

/** The two endings Whisper writes back. CodeMirror itself only holds `\n`. */
export type Eol = '\n' | '\r\n';

/**
 * Pick the ending to restore when saving.
 *
 * A file with only CRLF keeps CRLF. Any file containing a bare LF is treated
 * as LF rather than guessing at a mixed file, so we never mangle it further.
 */
export function detectEol(text: string): Eol {
  const crlf = text.split('\r\n').length - 1;
  if (crlf === 0) return '\n';
  const lf = text.split('\n').length - 1;
  return lf === crlf ? '\r\n' : '\n';
}

/**
 * Convert editor text (`\n`) to the document's on-disk line endings.
 *
 * Pure: the in-memory buffer is never touched. Any CRLF already present is
 * normalised first so the conversion is idempotent.
 */
export function forDisk(content: string, eol: Eol): string {
  if (eol !== '\r\n') return content;
  return content.replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
}

/**
 * Normalise file text to what CodeMirror holds, so the store and the editor
 * agree on one representation (lone `\r` too, which CM also splits on).
 */
export function forEditor(contents: string): string {
  return contents.replace(/\r\n?/g, '\n');
}
