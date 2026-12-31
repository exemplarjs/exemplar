import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import type { ResolvedSource } from '@exemplarjs/xml';
import {
  absoluteURI,
  canonicalEncoding,
  copyStringsInGroups,
  containsNonChar,
  decoderNameForText,
  DecoderRegistry,
  detectEncoding,
  fatalDecoder,
  NO_BYTES,
  parseURI,
  releaseMatchedText,
  withoutByteOrderMark,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { booleanResult, optionalString, propagatingEmpty, stringResult } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { escapeNonChars } from '@/functions/json/json-strings';
import { jsonValue } from '@/functions/json/parse-json';
import { definePreparedFunction } from '@/functions/signatures';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import { stringSequenceOf } from '@/runtime/plain-values';
import { isAvailable, readingAs, sourceAt } from './documents.ts';

/** Exemplar's own decoders. */
const DECODERS = new DecoderRegistry();

/** Decodes bytes by exemplar's decoder for an encoding, else by `TextDecoder`; fails on bytes it does not allow, and keeps a byte order mark. */
function decode(bytes: Uint8Array, encoding: string): string {
  const decoder = DECODERS.get(encoding)?.() ?? fatalDecoder(encoding);
  return decoder.decode(bytes);
}

/** Raises FOUT1190 for an encoding asked for that is not supported, whether or not the resource's own encoding wins. */
function checkEncoding(asked: string | undefined): void {
  if (asked === undefined) return;
  readingAs(XPathErrorCode.TEXT_NOT_DECODED, `The encoding ${asked} is not supported`, () =>
    decode(NO_BYTES, decoderNameForText(NO_BYTES, asked))
  );
}

/** A resource's text as given, or its bytes decoded, any byte order mark kept; FOUT1190 when they do not decode. */
function decodedText({ text, bytes = NO_BYTES }: ResolvedSource, encoding: string, uri: string): string {
  return text ?? readingAs(XPathErrorCode.TEXT_NOT_DECODED, `${uri} cannot be decoded`, () => decode(bytes, encoding));
}

/** A resource's text, decoded, without a byte order mark; FOUT1190 when it does not decode or holds characters XML cannot. */
function textOf(source: ResolvedSource, asked: string | undefined, uri: string): string {
  checkEncoding(asked);
  // The encoding the resource itself names, such as an HTTP charset, wins over the one asked for.
  const encoding = decoderNameForText(source.bytes ?? NO_BYTES, source.encoding ?? asked);
  const text = withoutByteOrderMark(decodedText(source, encoding, uri));
  if (containsNonChar(text, false))
    return dynamicError(XPathErrorCode.TEXT_NOT_DECODED, `${uri} holds a character XML cannot hold`);
  return text;
}

/** The encoding JSON's first bytes show: by a byte order mark, else by which bytes of its first character, always ASCII, are zero. */
function detectJSONEncoding(bytes: Uint8Array): string {
  const { byteOrderMark } = detectEncoding(bytes, true);
  if (byteOrderMark !== undefined) return byteOrderMark;
  const [first, second, third, fourth] = bytes;
  if (first === 0) return second === 0 ? 'utf-32be' : 'utf-16be';
  if (second !== 0) return 'utf-8';
  return third === 0 && fourth === 0 ? 'utf-32le' : 'utf-16le';
}

/** The encoding to decode JSON's bytes in: the one the resource itself names, in the byte order the bytes show, else the one they show. */
function jsonEncodingOf({ encoding, bytes = NO_BYTES }: ResolvedSource): string {
  const detected = detectJSONEncoding(bytes);
  if (encoding === undefined) return detected;
  const name = canonicalEncoding(encoding);
  if (name !== 'utf-16' && name !== 'utf-32') return name;
  return `${name}${detected.endsWith('le') ? 'le' : 'be'}`;
}

/** A resource's JSON text, decoded, with characters XML cannot hold as escapes; FOUT1190 when it does not decode. */
function jsonTextOf(source: ResolvedSource, uri: string): string {
  return escapeNonChars(decodedText(source, jsonEncodingOf(source), uri));
}

/** A text resource's URI made absolute against the static base URI; FOUT1170 for one that is not valid or has a fragment. */
function textURI(href: string, baseURI: string | undefined): string {
  const uri = absoluteURI(href, baseURI);
  if (uri === undefined || parseURI(uri)?.fragment !== undefined)
    return dynamicError(
      XPathErrorCode.TEXT_NOT_READ,
      `"${href}" is not a valid URI without a fragment that can be made absolute`
    );
  return uri;
}

/** What `read` makes of the text resource a URI, relative to a base URI, names, made once in an evaluation for each `kind` of reading. */
function readOnce(
  kind: string,
  href: string,
  { environment: { resources } }: CallContext,
  baseURI: string | undefined,
  read: (source: ResolvedSource, uri: string) => string
): Awaitable<string> {
  const uri = textURI(href, baseURI);
  return resources.answer(`${kind} ${uri}`, () =>
    after(sourceAt(uri, XPathErrorCode.TEXT_NOT_READ, resources), (source) => read(source, uri))
  );
}

/** The text a URI, relative to a base URI, names, decoded, read once in an evaluation for each encoding asked for. */
function textAt(
  href: string,
  encoding: string | undefined,
  context: CallContext,
  baseURI: string | undefined
): Awaitable<string> {
  return readOnce(`text ${encoding ?? ''}`, href, context, baseURI, (source, uri) => textOf(source, encoding, uri));
}

/** A line end: a carriage return and line feed together, or either alone. */
const LINE_END = /\r\n|\r|\n/;

/** Text split into lines at each line feed, carriage return, or both together, without an empty last line. */
function linesOf(text: string): string[] {
  let lines: string[];
  if (text.includes('\r')) {
    lines = text.split(LINE_END);
    // The pattern matched against the whole text, which the engine would keep for RegExp.input.
    releaseMatchedText();
  } else {
    lines = text.split('\n');
  }
  if (lines.at(-1) === '') lines.pop();
  // Copied, so that a kept line does not hold the whole text.
  copyStringsInGroups(lines);
  return lines;
}

/** A function of the text `$href`, its first argument, names in the encoding its second asks for; `whenEmpty` for no URI. */
function defineTextFunction(
  signature: string,
  implementation: (read: () => Awaitable<string>) => Awaitable<XdmValue>,
  whenEmpty: XdmValue = EMPTY_SEQUENCE
): FunctionDefinition {
  const definition = definePreparedFunction(signature, ({ baseURI }) =>
    propagatingEmpty(
      (href: string, [, encoding], context) =>
        implementation(() => textAt(href, optionalString(encoding), context, baseURI)),
      whenEmpty
    )
  );
  return { ...definition, readsResource: 'text' };
}

/** `fn:unparsed-text`, `fn:unparsed-text-lines` and `fn:unparsed-text-available` (F&O §14.8), and `fn:json-doc` (§17.5). */
export const TEXT_RESOURCE_FUNCTIONS: readonly FunctionDefinition[] = [
  defineTextFunction('fn:unparsed-text($href as xs:string?, $encoding? as xs:string) as xs:string?', (read) =>
    after(read(), stringResult)
  ),
  defineTextFunction('fn:unparsed-text-lines($href as xs:string?, $encoding? as xs:string) as xs:string*', (read) =>
    after(read(), (text) => stringSequenceOf(linesOf(text)))
  ),
  defineTextFunction(
    'fn:unparsed-text-available($href as xs:string?, $encoding? as xs:string) as xs:boolean',
    isAvailable,
    booleanResult(false)
  ),
  {
    ...definePreparedFunction('fn:json-doc($href as xs:string?, $options? as map(*)) as item()?', ({ baseURI }) =>
      propagatingEmpty((href: string, [, options], context) =>
        after(readOnce('json', href, context, baseURI, jsonTextOf), (text) => jsonValue(text, options))
      )
    ),
    readsResource: 'text',
  },
];
