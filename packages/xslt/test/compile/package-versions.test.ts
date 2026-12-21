import { describe, expect, it } from 'vitest';
import { findNewestPackage, isPackageVersion, isPackageVersionRange } from '@/compile/package-versions';

/** The package name the tests choose among versions of. */
const NAME = 'urn:p';

/** Whether a `package-version` range allows a version. */
function allows(range: string, version: string): boolean {
  return findNewestPackage([{ name: NAME, version }], NAME, range) !== undefined;
}

/** The version of the newest package of some versions that a range allows, if any. */
function findNewestVersion(versions: readonly string[], range = '*'): string | undefined {
  return findNewestPackage(
    versions.map((version) => ({ name: NAME, version })),
    NAME,
    range
  )?.version;
}

describe('package versions (XSLT §3.5.1)', () => {
  it.each(['2.0.5', '3.10-alpha', '1-alpha-2', ' 1.0 ', '1-\u{10000}'])('take %j as a version', (version) => {
    expect(isPackageVersion(version)).toBe(true);
  });

  it.each(['', '1.', '.1', '1-', '-a', '1-2a', '1.a', '1 .0', 'a'])('refuse %j as a version', (version) => {
    expect(isPackageVersion(version)).toBe(false);
  });

  it('are ordered as the specification lists them', () => {
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a package version, not an address
    const ordered = ['0-rc1', '0-rc2', '0', '1.0', '1.0.2', '1.0.3-rc1', '1.0.3', '1.0.3.2', '1.0.10'];
    for (const [index, version] of ordered.entries())
      expect(findNewestVersion(ordered.slice(0, index + 1).toReversed()), version).toBe(version);
  });

  it('compare names by code point, not by UTF-16 code unit', () => {
    expect(findNewestVersion(['1-\u{FFFD}', '1-\u{10000}'])).toBe('1-\u{10000}');
  });
});

describe('package version ranges (XSLT §3.5.1)', () => {
  it.each([
    ['*', '7.3-beta'],
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a package version, not an address
    ['9.5.0.8, 9.6+', '9.5.0.8'],
    ['9.5.0.8 ,9.6+', '10'],
    ['1.0', '1'],
    ['1.3.*', '1.3'],
    // eslint-disable-next-line sonarjs/no-hardcoded-ip -- a package version, not an address
    ['1.3.*', '1.3.10.2'],
    ['1.3.*', '1.3-beta'],
    ['1.0.*', '1'],
    ['1.3+', '1.3.2'],
    ['1.3-beta+', '1.3-gamma'],
    ['1.3-beta+', '1.3.0'],
    ['to 4.0', '4.0-beta'],
    ['to 3.3.*', '3.3.4621'],
    ['to 3.3.*', '2.0.6'],
    ['1 to 5', '5.0'],
    ['1 to 5.*', '5.7.2'],
    ['1.0-beta to 1.0', '1.0-beta.2'],
  ])('%j allows %s', (range, version) => {
    expect(allows(range, version)).toBe(true);
  });

  it.each([
    ['9.5.0.8, 9.6+', '9.5.1'],
    ['1.3.*', '1'],
    ['1.3.*', '1.35'],
    ['3.3-beta.*', '3.3-beta12'],
    ['3.3-beta.*', '3.3-beta.5'],
    ['1.3+', '1.3-beta'],
    ['1.3-beta+', '1.3-alpha'],
    ['to 4.0', '4.0.1'],
    ['to 3.3.*', '3.4.0-beta'],
    ['1 to 5', '5.1'],
    ['1 to 5', '0.9'],
    ['1 to 5.*', '6.0-beta'],
    ['1.0-beta to 1.0', '1.0-alpha'],
  ])('%j does not allow %s', (range, version) => {
    expect(allows(range, version)).toBe(false);
  });

  it.each(['* ', ' 1.0 to 2.*', '1, 2.*, 3+, to 4, 5 to 6'])('take %j as a range', (range) => {
    expect(isPackageVersionRange(range)).toBe(true);
  });

  it.each(['', '*, 1', '1,', '1 to', 'to', '1 to 2 to 3', '1.* to 2', 'a to 2', '1 to a', '1.*+', 'a.*', 'a+'])(
    'refuse %j as a range',
    (range) => {
      expect(isPackageVersionRange(range)).toBe(false);
    }
  );

  it.each(['1 2', '1.0 +', '1 2 to 3'])('refuse whitespace inside a version: %j', (range) => {
    expect(isPackageVersionRange(range)).toBe(false);
  });

  it('choose no package for text that is not a range', () => {
    expect(findNewestVersion(['1.0'], 'a')).toBe(undefined);
  });

  it('choose only packages of the name', () => {
    expect(findNewestPackage([{ name: 'urn:other', version: '1' }], NAME, '*')).toBe(undefined);
  });
});
