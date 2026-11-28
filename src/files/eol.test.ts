import { describe, expect, test } from 'vitest';

import { detectEol, forDisk, forEditor } from './eol';

describe('detectEol', () => {
  test('pure CRLF is preserved', () => {
    expect(detectEol('alpha\r\nbravo\r\n')).toBe('\r\n');
  });

  test('pure LF stays LF', () => {
    expect(detectEol('alpha\nbravo\n')).toBe('\n');
  });

  test('a mixed file falls back to LF instead of guessing', () => {
    expect(detectEol('alpha\r\nbravo\ncharlie')).toBe('\n');
  });

  test('a lone CR is not a CRLF document', () => {
    expect(detectEol('alpha\rbravo')).toBe('\n');
  });

  test('an empty file is LF', () => {
    expect(detectEol('')).toBe('\n');
  });
});

describe('forEditor', () => {
  test('normalises CRLF to LF', () => {
    expect(forEditor('alpha\r\nbravo')).toBe('alpha\nbravo');
  });

  test('normalises lone CR to LF', () => {
    expect(forEditor('alpha\rbravo')).toBe('alpha\nbravo');
  });

  test('is idempotent', () => {
    const once = forEditor('alpha\r\nbravo\rcharlie');
    expect(forEditor(once)).toBe(once);
    expect(once).toBe('alpha\nbravo\ncharlie');
  });

  test('leaves LF text untouched', () => {
    expect(forEditor('alpha\nbravo')).toBe('alpha\nbravo');
  });
});

describe('forDisk', () => {
  test('restores CRLF from the editor representation', () => {
    expect(forDisk('alpha\nbravo', '\r\n')).toBe('alpha\r\nbravo');
  });

  test('is idempotent when the content already contains CRLF', () => {
    const once = forDisk('alpha\nbravo', '\r\n');
    expect(forDisk(once, '\r\n')).toBe(once);
  });

  test('LF documents are written back unchanged', () => {
    expect(forDisk('alpha\nbravo', '\n')).toBe('alpha\nbravo');
  });

  test('round-trips a CRLF file through the editor and back', () => {
    const original = 'alpha\r\nbravo\r\n';
    const editor = forEditor(original);
    expect(editor).toBe('alpha\nbravo\n');
    expect(forDisk(editor, detectEol(original))).toBe(original);
  });
});
