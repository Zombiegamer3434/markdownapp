import { EditorState, type Text } from '@codemirror/state';
import { expect, test } from 'vitest';

import { collectTables, tableCellRanges } from './tables';

function doc(text: string): Text {
  return EditorState.create({ doc: text }).doc;
}

const TABLE = ['| Name | Value |', '| --- | :--: |', '| alpha | 1 |', '| beta | 22 |'].join(
  '\n'
);

test('a two-column table produces a cell range per cell, outer pipes excluded', () => {
  expect(tableCellRanges('| Name | Value |')).toEqual([
    [1, 7],
    [8, 15]
  ]);
});

test('escaped pipes stay inside their cell', () => {
  const cells = tableCellRanges('| a \\| b | c |');
  expect(cells).toHaveLength(2);
  expect(cells[0]).toEqual([1, 9]);
  expect('| a \\| b | c |'.slice(...cells[0])).toBe(' a \\| b ');
  expect('| a \\| b | c |'.slice(...cells[1])).toBe(' c ');
});

test('rows without an unescaped pipe have no cells', () => {
  expect(tableCellRanges('not a table row')).toEqual([]);
  expect(tableCellRanges('a \\| b \\| c')).toEqual([]);
});

test('a valid header + delimiter pair marks every row', () => {
  const rows = collectTables(doc(TABLE), () => false);
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3, 4]);
  expect(rows.get(1)?.role).toBe('header');
  expect(rows.get(2)?.role).toBe('delim');
  expect(rows.get(3)?.role).toBe('body');
  expect(rows.get(4)?.role).toBe('body');
  expect(rows.get(1)?.first).toBe(true);
  expect(rows.get(1)?.last).toBe(false);
  expect(rows.get(4)?.last).toBe(true);
});

test('the delimiter row drives column alignment', () => {
  const rows = collectTables(doc(TABLE), () => false);
  expect(rows.get(1)?.aligns).toEqual(['left', 'center']);
});

test('a delimiter with the wrong cell count is not a table', () => {
  const rows = collectTables(
    doc(['| a | b |', '| --- |', '| c | d |'].join('\n')),
    () => false
  );
  expect(rows.size).toBe(0);
});

test('a delimiter cell that is not dashes is not a table', () => {
  const rows = collectTables(
    doc(['| a | b |', '| --x | --- |', '| c | d |'].join('\n')),
    () => false
  );
  expect(rows.size).toBe(0);
});

test('a body row without a pipe ends the table', () => {
  const rows = collectTables(
    doc(['| a | b |', '| --- | --- |', '| c | d |', 'plain paragraph'].join('\n')),
    () => false
  );
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([1, 2, 3]);
});

test('the isCodeLine callback excludes fenced tables', () => {
  const source = [
    '```md',
    '| fake | table |',
    '| --- | --- |',
    '```',
    '',
    '| real | table |',
    '| --- | --- |',
    '| c | d |'
  ].join('\n');
  // Lines 1-4 are the fence and its content; the second table starts on 6.
  const isCodeLine = (lineNumber: number) => lineNumber <= 4;
  const rows = collectTables(doc(source), isCodeLine);
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([6, 7, 8]);
});

test('a table with no body is still marked as header + delimiter', () => {
  const rows = collectTables(doc(['| a | b |', '| --- | --- |'].join('\n')), () => false);
  expect([...rows.keys()].sort((a, b) => a - b)).toEqual([1, 2]);
  expect(rows.get(1)?.last).toBe(true);
});
