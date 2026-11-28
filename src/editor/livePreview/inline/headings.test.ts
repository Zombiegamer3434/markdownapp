import { EditorState, type Line } from '@codemirror/state';
import { expect, test } from 'vitest';

import type { LineContext, PendingDeco } from '../context';
import { buildHeadings } from './headings';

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

function ranges(decos: PendingDeco[]): Array<[number, number]> {
  return decos.map(({ from, to }): [number, number] => [from, to]);
}

test('an inactive ATX heading hides both marker runs', () => {
  const source = line('# H #');
  const decos = buildHeadings(source, context());

  expect(decos[0]).toMatchObject({ from: 0, to: 0 });
  expect(decos[0].deco.spec.class).toBe('ty-heading-1');
  expect(ranges(decos.slice(1))).toEqual([
    [0, 2],
    [3, 5]
  ]);
});

test('a heading without a closing run hides only the opener', () => {
  const source = line('## Title');
  expect(ranges(buildHeadings(source, context()))).toEqual([
    [0, 0],
    [0, 3]
  ]);
});

test('an active heading is sized but keeps its raw markers', () => {
  const source = line('### Live ###');
  const decos = buildHeadings(source, context({ active: true }));

  expect(decos).toHaveLength(1);
  expect(decos[0].deco.spec.class).toBe('ty-heading-3');
  expect(ranges(decos)).toEqual([[0, 0]]);
});

test('seven hashes are a paragraph, not a heading', () => {
  const source = line('####### too many');
  expect(buildHeadings(source, context())).toEqual([]);
});

test('a hash without following whitespace is not a heading', () => {
  const source = line('#not-a-heading');
  expect(buildHeadings(source, context())).toEqual([]);
});
