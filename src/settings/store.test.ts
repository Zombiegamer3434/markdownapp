import { expect, test } from 'vitest';

import { normalizeMeasure, normalizeZoom, MEASURE_DEFAULT, ZOOM_MAX, ZOOM_MIN } from './store';

test('normalizeZoom clamps to the allowed range', () => {
  expect(normalizeZoom(0.1)).toBe(ZOOM_MIN);
  expect(normalizeZoom(9)).toBe(ZOOM_MAX);
  expect(normalizeZoom(ZOOM_MIN)).toBe(ZOOM_MIN);
  expect(normalizeZoom(ZOOM_MAX)).toBe(ZOOM_MAX);
});

test('normalizeZoom snaps to a tenth without float noise', () => {
  expect(normalizeZoom(1)).toBe(1);
  expect(normalizeZoom(1.24)).toBe(1.2);
  expect(normalizeZoom(1.25)).toBe(1.3);
  expect(normalizeZoom(1.2000000000000002)).toBe(1.2);
});

test('normalizeZoom replaces non-finite values with the default', () => {
  expect(normalizeZoom(Number.NaN)).toBe(1);
  expect(normalizeZoom(Number.POSITIVE_INFINITY)).toBe(1);
  expect(normalizeZoom(Number.NEGATIVE_INFINITY)).toBe(1);
});

test('normalizeMeasure clamps to the allowed range', () => {
  expect(normalizeMeasure(1)).toBe(320);
  expect(normalizeMeasure(9999)).toBe(1600);
  expect(normalizeMeasure(320)).toBe(320);
  expect(normalizeMeasure(1600)).toBe(1600);
});

test('normalizeMeasure rounds to whole pixels without snapping to the slider step', () => {
  expect(normalizeMeasure(837.4)).toBe(837);
  expect(normalizeMeasure(837.6)).toBe(838);
  expect(normalizeMeasure(838)).toBe(838);
});

test('normalizeMeasure replaces non-finite values with the default', () => {
  expect(normalizeMeasure(Number.NaN)).toBe(MEASURE_DEFAULT);
  expect(normalizeMeasure(Number.POSITIVE_INFINITY)).toBe(MEASURE_DEFAULT);
});
