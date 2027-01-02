import { EMPTY_SEQUENCE, XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import {
  codePointAt,
  collapseWhitespace,
  copyString,
  escapeURI,
  isChar,
  percentEscape,
  splitWhitespace,
  SURROGATE_PAIR_LENGTH,
  trimWhitespace,
  Unicode,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { Collation } from '@/functions/collations/collation';
import type { FocusFreeFunction, FunctionDefinition } from '@/functions/function-library';
import {
  defineFunction,
  definePlainFunction,
  definePreparedPlainFunction,
  withContextOverload,
} from '@/functions/signatures';
import { READS_ITEM } from '@/runtime/dynamic-context';
import { characterCount, characters, collationOf, roundedRange, stringResult } from './values.ts';

const { SUPPLEMENTARY_FIRST } = Unicode;

/** `fn:substring`: the characters from a rounded start for a rounded length, counted in code points. */
function substring(text: string, start: number, length: number | undefined): string {
  const [from, to] = roundedRange(start, length);
  return characters(text).slice(from, to).join('');
}

/** What `fn:translate` writes for each character of a map string: the one at its position in the translation, or '' when there is none. */
function replacementsOf(map: string, translation: string): ReadonlyMap<string, string> {
  const translationCharacters = characters(translation);
  const replacements = new Map<string, string>();
  // A character the map repeats is translated by its first position.
  for (const [index, character] of characters(map).entries())
    if (!replacements.has(character)) replacements.set(character, translationCharacters[index] ?? '');
  return replacements;
}

/** `fn:translate` for one place it is called from, which works out the replacements again only when the map or translation changes. */
function createTranslator(): (text: string, map: string, translation: string) => string {
  let lastMap = '';
  let lastTranslation = '';
  let replacements: ReadonlyMap<string, string> = new Map();
  return (text, map, translation) => {
    if (map !== lastMap || translation !== lastTranslation) {
      // Copies, so that neither they nor the replacements hold a document they were read from.
      lastMap = copyString(map);
      lastTranslation = copyString(translation);
      replacements = replacementsOf(lastMap, lastTranslation);
    }
    let translated = '';
    for (const character of text) translated += replacements.get(character) ?? character;
    return translated;
  };
}

/** How many code points are made into text by one call: few, as the arguments of a call take up the stack. */
const CODE_POINT_GROUP_SIZE = 128;

/** `fn:codepoints-to-string`; FOCH0001 for a code point that is not an XML character. */
function codepointsToString(value: XdmValue): string {
  let text = '';
  let group: number[] = [];
  for (let position = 0; position < value.length; position++) {
    const codePoint = Number((value.at(position) as XdmAtomicValue).value);
    if (!isChar(codePoint, false))
      return dynamicError(XPathErrorCode.INVALID_CODE_POINT, `${codePoint} is not a valid XML character`);
    group.push(codePoint);
    if (group.length === CODE_POINT_GROUP_SIZE) {
      text += String.fromCodePoint(...group);
      group = [];
    }
  }
  return text + String.fromCodePoint(...group);
}

/** `fn:string-to-codepoints`: the code point of each character. */
function stringToCodepoints(text: string): XdmValue {
  const integers: XdmAtomicValue[] = [];
  for (let offset = 0; offset < text.length;) {
    const codePoint = codePointAt(text, offset);
    integers.push(XdmAtomicValue.integer(codePoint));
    offset += codePoint >= SUPPLEMENTARY_FIRST ? SURROGATE_PAIR_LENGTH : 1;
  }
  return sequenceOf(integers);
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

/** The characters `encode-for-uri` escapes: all but the unreserved. */
const NOT_URI_UNRESERVED = /[^A-Za-z0-9\-_.~]/gu;

/** The characters `escape-html-uri` escapes: any outside printable ASCII. */
const NOT_PRINTABLE_ASCII = /[^ -~]/gu;

/** A URI with the characters outside printable ASCII percent-encoded, as `escape-html-uri` does. */
function escapeHtmlUri(uri: string): string {
  return uri.replaceAll(NOT_PRINTABLE_ASCII, percentEscape);
}

/** Text of printable ASCII alone, which has nothing to normalize or escape. */
const PRINTABLE_ASCII = /^[ -~]*$/;

/** The URI in an attribute as the HTML serializer writes it: normalized, then escaped as `escape-html-uri` does. */
export function escapeURIAttribute(uri: string): string {
  return PRINTABLE_ASCII.test(uri) ? uri : escapeHtmlUri(uri.normalize('NFC'));
}

/** A function of two optional strings that finds the second in the first, by the collation. */
function withCollation(
  name: string,
  returnType: string,
  operation: (text: string, search: string, collation: Collation) => unknown
): FunctionDefinition {
  return definePreparedPlainFunction(
    `${name}($arg1 as xs:string?, $arg2 as xs:string?, $collation? as xs:string) as ${returnType}`,
    (evaluationContext) =>
      (_, text = '', search = '', uri?: string) =>
        operation(text, search, collationOf(uri, evaluationContext))
  );
}

/** A function of one argument, and its form without it, which is given the context item; XPDY0002 when there is none. */
function withContextArgument(definition: FocusFreeFunction): FunctionDefinition[] {
  return withContextOverload(definition, READS_ITEM, (evaluationContext, host) => {
    const implementation = definition.implementationForCall(evaluationContext, host);
    return (_, context) => implementation([new SingletonSequence(context.contextItem())], context);
  });
}

/** The functions on strings (F&O §5). */
export const STRING_FUNCTIONS: readonly FunctionDefinition[] = [
  ...withContextArgument(
    definePlainFunction('fn:string($arg as item()?) as xs:string', (_, text = '') => text, ['string'])
  ),
  ...withContextArgument(
    definePlainFunction('fn:string-length($arg as xs:string?) as xs:integer', (_, text = '') => characterCount(text))
  ),
  ...withContextArgument(
    definePlainFunction('fn:normalize-space($arg as xs:string?) as xs:string', (_, text = '') =>
      collapseWhitespace(text)
    )
  ),
  definePlainFunction(
    'fn:concat($arg1 as xs:anyAtomicType?, $arg2 as xs:anyAtomicType?, ...) as xs:string',
    (_, ...texts: (string | undefined)[]) => {
      let joined = '';
      for (const text of texts) joined += text ?? '';
      return joined;
    },
    ['string', 'string']
  ),
  definePlainFunction(
    'fn:string-join($arg1 as xs:anyAtomicType*, $arg2? as xs:string) as xs:string',
    (_, texts: readonly string[], separator = '') => texts.join(separator),
    ['strings']
  ),
  definePlainFunction(
    'fn:substring($sourceString as xs:string?, $start as xs:double, $length? as xs:double) as xs:string',
    (_, text = '', start: number, length?: number) => substring(text, start, length)
  ),
  withCollation('fn:contains', 'xs:boolean', (text, search, collation) => collation.matches(text, search, 'anywhere')),
  withCollation('fn:starts-with', 'xs:boolean', (text, search, collation) => collation.matches(text, search, 'start')),
  withCollation('fn:ends-with', 'xs:boolean', (text, search, collation) => collation.matches(text, search, 'end')),
  withCollation('fn:substring-before', 'xs:string', (text, search, collation) => {
    const match = collation.find(text, search, 'anywhere');
    return match === undefined ? '' : text.slice(0, match.index);
  }),
  withCollation('fn:substring-after', 'xs:string', (text, search, collation) => {
    const match = collation.find(text, search, 'anywhere');
    return match === undefined ? '' : text.slice(match.index + match.length);
  }),
  definePlainFunction('fn:upper-case($arg as xs:string?) as xs:string', (_, text = '') => text.toUpperCase()),
  definePlainFunction('fn:lower-case($arg as xs:string?) as xs:string', (_, text = '') => text.toLowerCase()),
  definePreparedPlainFunction(
    'fn:translate($arg as xs:string?, $mapString as xs:string, $transString as xs:string) as xs:string',
    () => {
      const translate = createTranslator();
      return (_, text = '', map: string, translation: string) => translate(text, map, translation);
    }
  ),
  defineFunction('fn:codepoints-to-string($arg as xs:integer*) as xs:string', ([codes = EMPTY_SEQUENCE]) =>
    stringResult(codepointsToString(codes))
  ),
  definePlainFunction('fn:string-to-codepoints($arg as xs:string?) as xs:integer*', (_, text = '') =>
    stringToCodepoints(text)
  ),
  definePreparedPlainFunction(
    'fn:compare($comparand1 as xs:string?, $comparand2 as xs:string?, $collation? as xs:string) as xs:integer?',
    (evaluationContext) => (_, first?: string, second?: string, uri?: string) =>
      first === undefined || second === undefined
        ? undefined
        : Math.sign(collationOf(uri, evaluationContext).compare(first, second))
  ),
  definePlainFunction(
    'fn:codepoint-equal($comparand1 as xs:string?, $comparand2 as xs:string?) as xs:boolean?',
    (_, first?: string, second?: string) => (first === undefined || second === undefined ? undefined : first === second)
  ),
  definePreparedPlainFunction(
    'fn:contains-token($input as xs:string*, $token as xs:string, $collation? as xs:string) as xs:boolean',
    (evaluationContext) => (_, input: readonly string[], token: string, uri?: string) => {
      const wanted = trimWhitespace(token);
      if (wanted === '') return false;
      const { compare } = collationOf(uri, evaluationContext);
      return input.some((text) => splitWhitespace(text).some((word) => compare(word, wanted) === 0));
    }
  ),
  definePlainFunction(
    'fn:normalize-unicode($arg as xs:string?, $normalizationForm? as xs:string) as xs:string',
    (_, text = '', form?: string) => normalizeUnicode(text, form)
  ),
  definePlainFunction('fn:encode-for-uri($uri-part as xs:string?) as xs:string', (_, text = '') =>
    text.replaceAll(NOT_URI_UNRESERVED, percentEscape)
  ),
  definePlainFunction('fn:iri-to-uri($iri as xs:string?) as xs:string', (_, text = '') => escapeURI(text)),
  definePlainFunction('fn:escape-html-uri($uri as xs:string?) as xs:string', (_, text = '') => escapeHtmlUri(text)),
];
