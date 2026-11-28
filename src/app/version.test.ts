import { describe, expect, test } from 'vitest';

import { isNewer } from './version';

describe('isNewer', () => {
  test('a higher patch is newer', () => {
    expect(isNewer('0.3.3', '0.3.4')).toBe(true);
  });

  test('a higher minor beats a higher patch', () => {
    expect(isNewer('0.3.9', '0.4.0')).toBe(true);
  });

  test('a higher major beats a higher minor', () => {
    expect(isNewer('0.9.9', '1.0.0')).toBe(true);
  });

  test('equal versions are not newer', () => {
    expect(isNewer('0.3.3', '0.3.3')).toBe(false);
  });

  test('an older latest is not newer', () => {
    expect(isNewer('0.3.4', '0.3.3')).toBe(false);
  });

  test('a leading v is ignored on either side', () => {
    expect(isNewer('0.3.3', 'v0.3.4')).toBe(true);
    expect(isNewer('v1.2.3', 'V1.3.0')).toBe(true);
  });

  test('prerelease suffixes compare on the numeric core', () => {
    expect(isNewer('0.3.3', '0.4.0-beta.1')).toBe(true);
    expect(isNewer('1.0.0-beta.2', '1.0.0')).toBe(false);
    expect(isNewer('1.0.0', '1.0.1-rc.1')).toBe(true);
  });

  test('build metadata is ignored', () => {
    expect(isNewer('1.0.0', '1.0.0+build.5')).toBe(false);
    expect(isNewer('1.0.0+old', '1.0.1+new')).toBe(true);
  });

  test('missing segments count as zero', () => {
    expect(isNewer('1.2', '1.2.0')).toBe(false);
    expect(isNewer('1.2', '1.2.1')).toBe(true);
  });

  test('malformed input does not throw and cannot invent a version', () => {
    expect(isNewer('garbage', 'garbage')).toBe(false);
    expect(isNewer('1.x.0', '1.0.0')).toBe(false);
    expect(isNewer('', '0.0.1')).toBe(true);
  });
});
