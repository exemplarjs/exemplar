import type { XdmAtomicValue, XdmValue } from '@exemplarjs/xdm';
import {
  Char,
  collapseWhitespace,
  escapeURI,
  isChar,
  percentEscape,
  splitWhitespace,
  trimWhitespace,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { Collation } from '@/functions/collations/collation';
import type { FunctionDefinition } from '@/functions/function-library';
import {
  defineFunction,
  definePlainFunction,
  definePlainWithContextForm,
  definePlainWithLast,
} from '@/functions/signatures';
import { characterCount, characters, collationOf, integerResult, roundedSlice, stringResult } from './values.ts';

/** Text in upper or lower case, character by character, without the context-sensitive rules such as the final sigma. */
function mapCase(text: string, upper: boolean): string {
  return characters(text)
    .map((character) => (upper ? character.toUpperCase() : character.toLowerCase()))
    .join('');
}

/** `fn:substring`: the characters from a rounded start for a rounded length, counted in code points. */
function substring(text: string, start: number, length: number | undefined): string {
  return roundedSlice(characters(text), start, length).join('');
}

/** `fn:translate`: each character in the map replaced by the one at its place in the translation, or removed when there is none. */
function translate(text: string, map: string, translation: string): string {
  const from = characters(map);
  const to = characters(translation);
  return characters(text)
    .map((character) => {
      const index = from.indexOf(character);
      if (index === -1) return character;
      return to[index] ?? '';
    })
    .join('');
}

/** `fn:codepoints-to-string`; FOCH0001 for a code point that is not an XML character. */
function codepointsToString(value: XdmValue): string {
  return value
    .map((item) => {
      const codePoint = Number((item as XdmAtomicValue).value);
      if (!isChar(codePoint, false))
        return dynamicError(XPathErrorCode.INVALID_CODE_POINT, `${codePoint} is not a valid XML character`);
      return String.fromCodePoint(codePoint);
    })
    .join('');
}

/** `fn:normalize-unicode`: NFC by default, or the form named; FOCH0003 for a form not supported. */
function normalizeUnicode(text: string, formName: string | undefined): string {
  const form = formName === undefined ? 'NFC' : trimWhitespace(formName).toUpperCase();
  if (form === '') return text;
  if (form !== 'NFC' && form !== 'NFD' && form !== 'NFKC' && form !== 'NFKD')
    return dynamicError(
      XPathErrorCode.UNSUPPORTED_NORMALIZATION_FORM,
      `The normalization form ${form} is not supported`
    );
  return text.normalize(form);
}

/** Percent-encodes the characters of a string that a test says to, as `encode-for-uri` and `escape-html-uri` do. */
function percentEncode(text: string, encodes: (character: string) => boolean): string {
  return Array.from(text, (character) => (encodes(character) ? percentEscape(character) : character)).join('');
}

/** The characters `encode-for-uri` leaves as they are. */
const URI_UNRESERVED = /^[A-Za-z0-9\-_.~]$/;

/** Whether `escape-html-uri` encodes a character: any outside printable ASCII. */
function htmlEncodes(character: string): boolean {
  const codePoint = character.codePointAt(0) as number;
  return codePoint < Char.SPACE || codePoint > Char.TILDE;
}

/** Text that `escape-html-uri` leaves as it is. */
const PRINTABLE_ASCII_ONLY = /^[\u0020-\u007E]*$/;

/** A URI with the characters outside printable ASCII percent-encoded, as `escape-html-uri` and the HTML serializer do. */
export function escapeHtmlUri(uri: string): string {
  return PRINTABLE_ASCII_ONLY.test(uri) ? uri : percentEncode(uri, htmlEncodes);
}

/** The parameter a function that compares strings takes last, when its collation is named. */
const COLLATION_PARAMETER = '$collation as xs:string';

/** A function of two optional strings that finds the second in the first, by the collation, with and without a collation argument. */
function withCollation(
  name: string,
  returnType: string,
  operation: (text: string, search: string, collation: Collation) => unknown
): FunctionDefinition[] {
  return definePlainWithLast(
    `${name}($arg1 as xs:string?, $arg2 as xs:string?) as ${returnType}`,
    COLLATION_PARAMETER,
    (context, text = '', search = '', uri?: string) => operation(text, search, collationOf(uri, context))
  );
}

/** The functions on strings (F&O §5). */
export const STRING_FUNCTIONS: readonly FunctionDefinition[] = [
  ...definePlainWithContextForm('fn:string($arg as item()?) as xs:string', (_, text = '') => text, ['string']),
  ...definePlainWithContextForm('fn:string-length($arg as xs:string?) as xs:integer', (_, text = '') =>
    characterCount(text)
  ),
  ...definePlainWithContextForm('fn:normalize-space($arg as xs:string?) as xs:string', (_, text = '') =>
    collapseWhitespace(text)
  ),
  definePlainFunction(
    'fn:concat($arg1 as xs:anyAtomicType?, $arg2 as xs:anyAtomicType?, ...) as xs:string',
    (_, ...parts: (string | undefined)[]) => parts.join(''),
    ['string', 'string']
  ),
  ...definePlainWithLast(
    'fn:string-join($arg1 as xs:anyAtomicType*) as xs:string',
    '$arg2 as xs:string',
    (_, texts: readonly string[], separator = '') => texts.join(separator),
    ['strings']
  ),
  ...definePlainWithLast(
    'fn:substring($sourceString as xs:string?, $start as xs:double) as xs:string',
    '$length as xs:double',
    (_, text = '', start: number, length?: number) => substring(text, start, length)
  ),
  ...withCollation(
    'fn:contains',
    'xs:boolean',
    (text, search, collation) => collation.find(text, search, 'anywhere') !== undefined
  ),
  ...withCollation(
    'fn:starts-with',
    'xs:boolean',
    (text, search, collation) => collation.find(text, search, 'start') !== undefined
  ),
  ...withCollation(
    'fn:ends-with',
    'xs:boolean',
    (text, search, collation) => collation.find(text, search, 'end') !== undefined
  ),
  ...withCollation('fn:substring-before', 'xs:string', (text, search, collation) => {
    const match = collation.find(text, search, 'anywhere');
    return match === undefined ? '' : text.slice(0, match.index);
  }),
  ...withCollation('fn:substring-after', 'xs:string', (text, search, collation) => {
    const match = collation.find(text, search, 'anywhere');
    return match === undefined ? '' : text.slice(match.index + match.length);
  }),
  definePlainFunction('fn:upper-case($arg as xs:string?) as xs:string', (_, text = '') => mapCase(text, true)),
  definePlainFunction('fn:lower-case($arg as xs:string?) as xs:string', (_, text = '') => mapCase(text, false)),
  definePlainFunction(
    'fn:translate($arg as xs:string?, $mapString as xs:string, $transString as xs:string) as xs:string',
    (_, text = '', map: string, to: string) => translate(text, map, to)
  ),
  defineFunction('fn:codepoints-to-string($arg as xs:integer*) as xs:string', ([codes = []]) =>
    stringResult(codepointsToString(codes))
  ),
  definePlainFunction('fn:string-to-codepoints($arg as xs:string?) as xs:integer*', (_, text = '') =>
    characters(text).flatMap((character) => integerResult(character.codePointAt(0) as number))
  ),
  ...definePlainWithLast(
    'fn:compare($comparand1 as xs:string?, $comparand2 as xs:string?) as xs:integer?',
    COLLATION_PARAMETER,
    (context, first?: string, second?: string, uri?: string) =>
      first === undefined || second === undefined
        ? undefined
        : Math.sign(collationOf(uri, context).compare(first, second))
  ),
  definePlainFunction(
    'fn:codepoint-equal($comparand1 as xs:string?, $comparand2 as xs:string?) as xs:boolean?',
    (_, first?: string, second?: string) => (first === undefined || second === undefined ? undefined : first === second)
  ),
  ...definePlainWithLast(
    'fn:contains-token($input as xs:string*, $token as xs:string) as xs:boolean',
    COLLATION_PARAMETER,
    (context, input: readonly string[], token: string, uri?: string) => {
      const wanted = trimWhitespace(token);
      if (wanted === '') return false;
      const { compare } = collationOf(uri, context);
      return input.some((text) => splitWhitespace(text).some((word) => compare(word, wanted) === 0));
    }
  ),
  ...definePlainWithLast(
    'fn:normalize-unicode($arg as xs:string?) as xs:string',
    '$normalizationForm as xs:string',
    (_, text = '', form?: string) => normalizeUnicode(text, form)
  ),
  definePlainFunction('fn:encode-for-uri($uri-part as xs:string?) as xs:string', (_, text = '') =>
    percentEncode(text, (character) => !URI_UNRESERVED.test(character))
  ),
  definePlainFunction('fn:iri-to-uri($iri as xs:string?) as xs:string', (_, text = '') => escapeURI(text)),
  definePlainFunction('fn:escape-html-uri($uri as xs:string?) as xs:string', (_, text = '') => escapeHtmlUri(text)),
];
