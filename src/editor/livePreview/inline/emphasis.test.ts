import { EditorState, type Line } from '@codemirror/state';
import { expect, test } from 'vitest';

import type { LineContext, PendingDeco } from '../context';
import { buildEmphasis } from './emphasis';

function line(text: string): Line {
  return EditorState.create({ doc: text }).doc.line(1);
}

function context(overrides: Partial<LineContext> = {}): LineContext {
  return {
    active: false,
    claimed: [],
    resolveImage: (src) => src,
    references: new Map(),
    ...overrides
  };
}

/** Ranges in source order, plus the class of every decoration. */
function ranges(decos: PendingDeco[]): Array<[number, number]> {
  return decos
    .map(({ from, to }): [number, number] => [from, to])
    .sort((a, b) => a[0] - b[0]);
}

function classes(decos: PendingDeco[]): Array<string | undefined> {
  return decos.map(({ deco }) => deco.spec.class as string | undefined);
}

test('**bold** hides both delimiter runs', () => {
  const source = line('**b**');
  expect(ranges(buildEmphasis(source, context()))).toEqual([
    [0, 2],
    [3, 5]
  ]);
});

test('_italic_ hides both single underscores', () => {
  const source = line('_i_');
  expect(ranges(buildEmphasis(source, context()))).toEqual([
    [0, 1],
    [2, 3]
  ]);
});

test('__bold__ hides both double underscores', () => {
  const source = line('__b__');
  expect(ranges(buildEmphasis(source, context()))).toEqual([
    [0, 2],
    [3, 5]
  ]);
});

test('nested emphasis pairs the inner run before the outer one', () => {
  const source = line('**a *b* c**');
  expect(ranges(buildEmphasis(source, context()))).toEqual([
    [0, 2],
    [4, 5],
    [6, 7],
    [9, 11]
  ]);
});

test('underscores inside a word stay literal', () => {
  const source = line('my_file_name.md');
  expect(buildEmphasis(source, context())).toEqual([]);
});

test('spaced asterisks are multiplication, not emphasis', () => {
  const source = line('2 * 3 * 4');
  expect(buildEmphasis(source, context())).toEqual([]);
});

test('an underscore run touching a word does not pair', () => {
  const source = line('__bold__s');
  expect(buildEmphasis(source, context())).toEqual([]);
});

test('~~strikethrough~~ hides its markers and marks the content', () => {
  const source = line('~~gone~~');
  const decos = buildEmphasis(source, context());
  // Two hidden delimiter runs plus the mark over the content between them.
  const replaces = decos.filter(({ deco }) => deco.spec.class === undefined);
  expect(ranges(replaces)).toEqual([
    [0, 2],
    [6, 8]
  ]);
  expect(classes(decos)).toEqual([undefined, undefined, 'ty-strike']);
  expect(decos[2]).toMatchObject({ from: 2, to: 6 });
});

test('a delimiter claimed by an earlier rule stays literal', () => {
  const source = line('**b**');
  const decos = buildEmphasis(
    source,
    context({ claimed: [{ from: 0, to: 2, kind: 'code' }] })
  );
  expect(decos).toEqual([]);
});
