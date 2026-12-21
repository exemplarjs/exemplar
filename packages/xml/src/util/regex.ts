/**
 * XPath and XML Schema regular expressions as JavaScript `RegExp`s. `fn:matches`, `fn:replace`,
 * `fn:tokenize` and `fn:analyze-string` take XPath's dialect and flags (F&O 3.1 §5.6); pattern
 * facets take XSD's, which must match the whole string and has no flags (XSD 1.1 Part 2 §G).
 *
 * ```ts
 * translateRegex('[a-z-[aeiou]]+', 'i', 'xpath').regex.test('XYZ'); // true
 * translateRegex('\\d{3}', '', 'xsd').regex.test('1234'); // false: XSD anchors the pattern
 * ```
 */

import { ErrorFactory } from './errors.ts';
import { RegexError } from './regex-error.ts';
import { type PatternOptions, type RegexDialect, translatePattern } from './regex-parser.ts';

export type { RegexDialect } from './regex-parser.ts';

/** A translated regular expression. */
export interface TranslatedRegex {
  /** The expression, with the `v` flag only, so `test` and `exec` ignore `lastIndex` and it can be shared. */
  readonly regex: RegExp;
  /** The expression with the `g` flag too, for `matchAll` and `replaceAll`, which start at 0 whatever its `lastIndex`, so it can be shared. */
  readonly global: RegExp;
  /** `global` with the `d` flag too, whose matches give each group's position, which only some callers need. */
  readonly withIndices: RegExp;
  /** The text the pattern matches, when it is plain text matched exactly, so a plain string search finds it; else undefined. */
  readonly plainText: string | undefined;
  /** How many groups capture, numbered from 1 by their opening parentheses as in XPath. */
  readonly groupCount: number;
  /** Each capturing group's enclosing capturing group, by number, 0 for none; index 0 is unused. */
  readonly groupParents: readonly number[];
}

/** The flags XPath allows (F&O 3.1 §5.6.2). */
const XPATH_FLAGS = new Set(['s', 'm', 'i', 'x', 'q']);

/**
 * Translates an XPath or XSD regular expression with its flags into a JavaScript one. Throws a
 * `RegexError` of kind `invalid-flags` for flags the dialect does not allow, and of kind
 * `invalid-pattern` for a pattern it does not.
 */
export function translateRegex(pattern: string, flags: string, dialect: RegexDialect): TranslatedRegex {
  checkRegexFlags(flags, dialect);
  const { source, groupCount, groupParents, plainText } = translatePattern(pattern, optionsFor(flags, dialect));
  let withIndices: RegExp | undefined;
  return {
    regex: engineRegex(source, 'v', pattern),
    global: engineRegex(source, 'gv', pattern),
    // Built on first use, as few callers need it; the engine took the same source for `global`.
    get withIndices() {
      withIndices ??= new RegExp(source, 'dgv');
      return withIndices;
    },
    plainText,
    groupCount,
    groupParents,
  };
}

/** A translated pattern as a `RegExp`; one the engine refuses, such as a quantifier above its limit, is an invalid pattern. */
function engineRegex(source: string, flags: string, pattern: string): RegExp {
  try {
    return new RegExp(source, flags);
  } catch (error) {
    const { message } = ErrorFactory.expect(error, SyntaxError);
    const reason = `the JavaScript engine does not accept it (${message})`;
    throw ErrorFactory.create(RegexError, 'invalid-pattern', reason, pattern, undefined);
  }
}

/** Throws a `RegexError` of kind `invalid-flags` unless every flag is one XPath allows; XSD allows none. */
export function checkRegexFlags(flags: string, dialect: RegexDialect): void {
  if (dialect === 'xsd') {
    if (flags !== '') throw flagError('XML Schema patterns take no flags', flags);
    return;
  }
  for (const flag of flags) {
    if (!XPATH_FLAGS.has(flag)) throw flagError(`"${flag}" is not one of the flags s, m, i, x and q`, flags);
  }
}

/** The error for flags the dialect does not allow. */
function flagError(reason: string, flags: string): RegexError {
  return ErrorFactory.create(RegexError, 'invalid-flags', reason, flags, undefined);
}

/** The translation options the flags ask for; `q` turns off `s`, `m` and `x`, but not `i`. */
function optionsFor(flags: string, dialect: RegexDialect): PatternOptions {
  const literal = flags.includes('q');
  return {
    dialect,
    caseInsensitive: flags.includes('i'),
    dotAll: !literal && flags.includes('s'),
    multiline: !literal && flags.includes('m'),
    ignoreWhitespace: !literal && flags.includes('x'),
    literal,
  };
}

/** Matches the empty string, so that a match on it replaces the text the engine last matched in. */
const EMPTY_MATCH = /^/;

/** Has the engine let go of the text a regular expression last matched in, which it keeps for `RegExp.input`. */
export function releaseMatchedText(): void {
  void EMPTY_MATCH.test('');
}
