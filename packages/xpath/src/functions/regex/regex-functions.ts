import { splitWhitespace, type TranslatedRegex } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { FunctionDefinition } from '@/functions/function-library';
import { definePlainFunction } from '@/functions/signatures';
import { defineWithFlags, segments } from './compiled-regex.ts';

/** A piece of a replacement string: literal text, or the text a group matched, 0 being the whole match. */
type ReplacementSegment = string | { readonly group: number };

/** The parts of a replacement string: an escaped `\` or `$`, a `$` with digits, a lone `\` or `$`, and text. */
const REPLACEMENT_TOKEN = /\\([\\$])|\$(\d+)|[\\$]|[^\\$]+/g;

/** A replacement string with a bad `\` or `$`: FORX0004. */
function invalidReplacement(replacement: string): never {
  return dynamicError(
    XPathErrorCode.INVALID_REPLACEMENT,
    `${JSON.stringify(replacement)} is not a valid replacement string`
  );
}

/** How many of the digits after a `$` are its group's number: the first, and more as long as a group of the number exists. */
function groupNumberLength(digits: string, groupCount: number): number {
  let length = 1;
  while (length < digits.length && Number(digits.slice(0, length + 1)) <= groupCount) length++;
  return length;
}

/**
 * A replacement string's parts (F&O §5.6.4): `\\` and `\$` stand for themselves, and `$` with
 * digits for a group, its number as long as a group of that number exists, any further digits
 * text; FORX0004 for any other `\` or `$`. With the `q` flag the string is all text.
 */
function parseReplacement(replacement: string, groupCount: number, literal: boolean): ReplacementSegment[] {
  if (literal) return [replacement];
  const parsed: ReplacementSegment[] = [];
  let text = '';
  REPLACEMENT_TOKEN.lastIndex = 0;
  for (let found = REPLACEMENT_TOKEN.exec(replacement); found !== null; found = REPLACEMENT_TOKEN.exec(replacement)) {
    const [token, escaped, digits] = found;
    if (token === '\\' || token === '$') invalidReplacement(replacement);
    if (digits === undefined) text += escaped ?? token;
    else {
      const length = groupNumberLength(digits, groupCount);
      parsed.push(text, { group: Number(digits.slice(0, length)) });
      text = digits.slice(length);
    }
  }
  parsed.push(text);
  return parsed;
}

/** `fn:replace`: each match replaced by the replacement, its group references filled in; a group that matched nothing gives `''`. */
function replace(input: string, translated: TranslatedRegex, replacement: string, isLiteral: boolean): string {
  const { global, groupCount } = translated;
  // Without a `\` or a `$`, which JavaScript reads by rules of its own, the replacement is all text.
  if (!/[\\$]/.test(replacement)) return input.replaceAll(global, replacement);
  const replacementSegments = parseReplacement(replacement, groupCount, isLiteral);
  // The match, then what its groups matched, then its position and the input.
  return input.replaceAll(global, (...replacerArguments: (string | undefined)[]) => {
    let result = '';
    for (const segment of replacementSegments) {
      if (typeof segment === 'string') result += segment;
      else if (segment.group <= groupCount) result += replacerArguments[segment.group] ?? '';
    }
    return result;
  });
}

/** `fn:tokenize`: the text between the separators the pattern matches, empty for empty input; a separator at the start gives a leading `''`. */
function tokenize(input: string, translated: TranslatedRegex): string[] {
  if (input === '') return [];
  if (translated.plainText !== undefined) return input.split(translated.plainText);
  // Splitting by an expression with groups would put what they matched between the tokens.
  if (translated.groupCount === 0) return input.split(translated.regex);
  return Array.from(segments(translated.global, input), ({ from, match }) => input.slice(from, match?.index));
}

/** The regular expression functions (F&O §5.6), but `analyze-string`, which builds a tree. */
export const REGEX_FUNCTIONS: readonly FunctionDefinition[] = [
  defineWithFlags(
    'fn:matches($input as xs:string?, $pattern as xs:string, $flags? as xs:string) as xs:boolean',
    'allowed',
    ([input], regex) => regex.regex.test(input)
  ),
  defineWithFlags(
    'fn:replace($input as xs:string?, $pattern as xs:string, $replacement as xs:string, $flags? as xs:string) as xs:string',
    'refused',
    ([input, , replacement = ''], regex, flags) => replace(input, regex, replacement, flags.includes('q'))
  ),
  definePlainFunction('fn:tokenize($input as xs:string?) as xs:string*', (_, input = '') => splitWhitespace(input)),
  defineWithFlags(
    'fn:tokenize($input as xs:string?, $pattern as xs:string, $flags? as xs:string) as xs:string*',
    'refused',
    ([input], regex) => tokenize(input, regex)
  ),
];
