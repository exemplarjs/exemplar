import { byCodePoint, isNcName, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';

/** A package version: its integers, and the name after them if it has one, as `1.0.3-rc1` has 1, 0, 3 and `rc1`. */
interface PackageVersion {
  readonly components: readonly number[];
  readonly qualifier: string | undefined;
}

/** A test of versions against one range of a `package-version` list. */
type RangeTest = (version: PackageVersion) => boolean;

/** What a range written as a prefix ends with, as `1.3.*` matches 1.3, 1.3.5 and 1.3-beta. */
const WILDCARD_SUFFIX = '.*';
/** What a range of every version from one ends with, as `2+`. */
const FROM_SUFFIX = '+';
/** The word between the ends of a range, as in `1 to 2.*`. */
const RANGE_TO = 'to';
/** The range that allows every version. */
export const ANY_VERSION = '*';

/** A package version: its integers, dot-separated, and what follows a hyphen, which must be a name. */
const PACKAGE_VERSION = /^(?<components>\d+(?:\.\d+)*)(?:-(?<qualifier>.*))?$/v;

/** Reads a package version: integers, then a name after a hyphen if it has one; undefined for any other text. */
function parseVersion(text: string): PackageVersion | undefined {
  const { components, qualifier } = PACKAGE_VERSION.exec(trimWhitespace(text))?.groups ?? {};
  if (components === undefined || (qualifier !== undefined && !isNcName(qualifier))) return undefined;
  return { components: components.split('.').map(Number), qualifier };
}

/** Whether text is a package version. */
export function isPackageVersion(text: string): boolean {
  return parseVersion(text) !== undefined;
}

/** Compares two versions: integer by integer, one that is missing as zero, then by name, a version with no name the later. */
function compareVersions(first: PackageVersion, second: PackageVersion): number {
  for (let index = 0; index < Math.max(first.components.length, second.components.length); index++) {
    const firstComponent = first.components[index] ?? 0;
    const secondComponent = second.components[index] ?? 0;
    if (firstComponent !== secondComponent) return firstComponent < secondComponent ? -1 : 1;
  }
  if (first.qualifier !== undefined && second.qualifier !== undefined)
    return byCodePoint(first.qualifier, second.qualifier);
  return Number(first.qualifier === undefined) - Number(second.qualifier === undefined);
}

/** Whether a version starts with the integers of a prefix, one that is missing as zero; none starts with a name. */
function hasPrefix(version: PackageVersion, prefix: PackageVersion): boolean {
  return (
    prefix.qualifier === undefined &&
    prefix.components.every((number, index) => number === (version.components[index] ?? 0))
  );
}

/** A text without the suffix it ends with, or undefined when it does not end with it. */
function stripSuffix(text: string, suffix: string): string | undefined {
  return text.endsWith(suffix) ? text.slice(0, -suffix.length) : undefined;
}

/** A range of one term as a test of versions: a version, a prefix ending `.*`, or a version and later ending `+`. */
function createTermTest(text: string): RangeTest | undefined {
  const prefix = stripSuffix(text, WILDCARD_SUFFIX);
  const from = stripSuffix(text, FROM_SUFFIX);
  const bound = parseVersion(prefix ?? from ?? text);
  if (bound === undefined) return undefined;
  if (prefix !== undefined) return (version) => hasPrefix(version, bound);
  if (from !== undefined) return (version) => compareVersions(version, bound) >= 0;
  return (version) => compareVersions(version, bound) === 0;
}

/** One range of a list as a test of versions, a term or `to` between ends; undefined when it is not written as a range. */
function createRangeTest(range: string): RangeTest | undefined {
  const words = splitWhitespace(range);
  const toIndex = words.indexOf(RANGE_TO);
  // Whitespace only around `to`: one word, or one word after `to` and at most one before it.
  if (toIndex === -1) return words.length === 1 ? createTermTest(words[0] as string) : undefined;
  const endIndex = toIndex + 1;
  if (toIndex > 1 || endIndex !== words.length - 1) return undefined;
  const end = words[endIndex] as string;
  const prefix = stripSuffix(end, WILDCARD_SUFFIX);
  const first = toIndex === 1 ? parseVersion(words[0] as string) : undefined;
  const last = parseVersion(prefix ?? end);
  if ((toIndex === 1 && first === undefined) || last === undefined) return undefined;
  return (version) =>
    (first === undefined || compareVersions(version, first) >= 0) &&
    ((prefix !== undefined && hasPrefix(version, last)) || compareVersions(version, last) <= 0);
}

/** The tests of a `package-version` range: `*`, or ranges separated by commas; undefined when one is no range. */
function createRangeTests(text: string): RangeTest[] | undefined {
  const ranges = trimWhitespace(text);
  if (ranges === ANY_VERSION) return [() => true];
  const tests = ranges.split(',').map((range) => createRangeTest(range));
  return tests.every((test) => test !== undefined) ? tests : undefined;
}

/** Whether text is a `package-version` range of `xsl:use-package`. */
export function isPackageVersionRange(text: string): boolean {
  return createRangeTests(text) !== undefined;
}

/** The newest of the packages of a name whose version a range allows, if there is one. */
export function findNewestPackage<Package extends { readonly name: string; readonly version: string }>(
  packages: readonly Package[],
  name: string,
  range: string
): Package | undefined {
  const tests = createRangeTests(range) ?? [];
  const candidates = packages.flatMap((each) => {
    const version = each.name === name ? parseVersion(each.version) : undefined;
    return version !== undefined && tests.some((test) => test(version)) ? [{ package: each, version }] : [];
  });
  return candidates.toSorted((first, second) => compareVersions(second.version, first.version))[0]?.package;
}
