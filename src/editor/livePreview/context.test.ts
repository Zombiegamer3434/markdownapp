import { EditorState } from '@codemirror/state';
import { expect, test } from 'vitest';

import { findImageSource, linkDestination } from './context';

test('a plain destination is returned as-is', () => {
  expect(linkDestination('https://example.com/path')).toBe('https://example.com/path');
});

test('a double-quoted title is stripped', () => {
  expect(linkDestination('https://example.com "Example title"')).toBe(
    'https://example.com'
  );
});

test('single-quoted and parenthesised titles are stripped', () => {
  expect(linkDestination("https://example.com 'Example'")).toBe('https://example.com');
  expect(linkDestination('https://example.com (Example)')).toBe('https://example.com');
});

test('an angle-bracketed destination keeps its spaces and drops the title', () => {
  expect(linkDestination('<https://example.com/a b> "Title"')).toBe(
    'https://example.com/a b'
  );
});

test('parentheses inside a URL survive', () => {
  expect(linkDestination('https://en.wikipedia.org/wiki/Foo_(bar)')).toBe(
    'https://en.wikipedia.org/wiki/Foo_(bar)'
  );
  expect(linkDestination('https://en.wikipedia.org/wiki/Foo_(bar) "Wiki"')).toBe(
    'https://en.wikipedia.org/wiki/Foo_(bar)'
  );
});

test('escapes are left for the consumer to interpret', () => {
  expect(linkDestination('a\\(b\\)')).toBe('a\\(b\\)');
});

test('an unclosed angle bracket degrades to the trimmed source', () => {
  expect(linkDestination('<unterminated destination')).toBe(
    '<unterminated destination'
  );
});

test('findImageSource uses the same destination rules', () => {
  expect(findImageSource('./img/pic.png "A picture"')).toBe('./img/pic.png');
  expect(findImageSource('<./img/a b.png>')).toBe('./img/a b.png');
  expect(findImageSource('C:\\pics\\a.png')).toBe('C:\\pics\\a.png');
});

test('the helper is pure over a document line slice', () => {
  const text = '![alt](pic.png "title")';
  const line = EditorState.create({ doc: text }).doc.line(1);
  expect(findImageSource(line.text.slice(7, 22))).toBe('pic.png');
});
