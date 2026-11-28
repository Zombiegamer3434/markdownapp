import { EditorState, type Line } from '@codemirror/state';
import { expect, test } from 'vitest';

import type { LineContext, PendingDeco } from '../context';
import { buildLists } from './lists';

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

test('a top-level bullet hides its marker and gets a list gutter', () => {
  const decos = buildLists(line('- item'), context());
  expect(decos[0].deco.spec.class).toBe('ty-list');
  expect(decos[0].deco.spec.attributes).toBeUndefined();
  expect(ranges(decos)).toEqual([
    [0, 0],
    [0, 2]
  ]);
});

test('an indented bullet hides the indent together with the marker', () => {
  const decos = buildLists(line('  - item'), context());
  expect(decos[0].deco.spec.attributes).toEqual({ style: '--ty-indent: 2' });
  expect(ranges(decos)).toEqual([
    [0, 0],
    [0, 4]
  ]);
});

test('an ordered marker stays visible', () => {
  const decos = buildLists(line('1. item'), context());
  expect(decos).toHaveLength(1);
  expect(decos[0].deco.spec.class).toBe('ty-ordered');
  expect(ranges(decos)).toEqual([[0, 0]]);
});

test('an indented ordered item hides only the indent', () => {
  const decos = buildLists(line('  1. item'), context());
  expect(decos[0].deco.spec.attributes).toEqual({ style: '--ty-indent: 2' });
  expect(ranges(decos)).toEqual([
    [0, 0],
    [0, 2]
  ]);
});

test('task rows are left to the tasks rule', () => {
  const ctx = context();
  expect(buildLists(line('- [ ] todo'), ctx)).toEqual([]);
  expect(buildLists(line('- [x] done'), ctx)).toEqual([]);
  expect(ctx.claimed).toEqual([]);
});

test('a paragraph is untouched', () => {
  const decos = buildLists(line('plain text'), context());
  expect(decos).toEqual([]);
});

test('bullets claim their hidden span so later rules do not reuse it', () => {
  const ctx = context();
  buildLists(line('- item'), ctx);
  expect(ctx.claimed).toEqual([{ from: 0, to: 2, kind: 'syntax' }]);
});
