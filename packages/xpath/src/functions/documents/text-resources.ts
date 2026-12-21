import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import type { ResolvedSource } from '@exemplarjs/xml';
import {
  absoluteURI,
  BYTE_MASK,
  BYTE_ORDER_MARK,
  Char,
  copyStringsInGroups,
  ErrorFactory,
  containsNonChar,
  parseURI,
  releaseMatchedText,
  startsWithBytes,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { booleanResult, optionalString, propagatingEmpty, stringResult } from '@/functions/core/values';
import type { FunctionDefinition } from '@/functions/function-library';
import { jsonValue } from '@/functions/json/parse-json';
import { definePreparedFunction } from '@/functions/signatures';
import { after, type Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import { stringSequenceOf } from '@/runtime/plain-values';
import { isAvailable, readingAs, sourceAt } from './documents.ts';

/** How many bytes at the start of a resource are searched for an XML declaration. */
const DECLARATION_SEARCH_LENGTH = 100;

/** The encoding a byte order mark at the start of bytes names, or undefined. */
function byteOrderMark(bytes: Uint8Array): string | undefined {
  if (startsWithBytes(bytes, BYTE_ORDER_MARK.UTF8)) return 'utf-8';
  if (startsWithBytes(bytes, BYTE_ORDER_MARK.UTF16BE)) return 'utf-16be';
  if (startsWithBytes(bytes, BYTE_ORDER_MARK.UTF16LE)) return 'utf-16le';
  return undefined;
}

/** The encoding an XML declaration at the start of ASCII-compatible bytes names, as a heuristic for XML resources. */
function declaredEncoding(bytes: Uint8Array): string | undefined {
  const head = String.fromCodePoint(...bytes.subarray(0, DECLARATION_SEARCH_LENGTH));
  return /^<\?xml[^>]*?encoding\s*=\s*["']([A-Za-z][\w.-]*)["']/.exec(head)?.[1];
}

/**
 * The encoding to decode a resource's bytes in: the one the resource itself names (an HTTP charset,
 * say), else the one asked for, else what the bytes show, else UTF-8; a byte order mark settles UTF-16's byte order.
 */
function encodingOf(source: ResolvedSource, bytes: Uint8Array, asked: string | undefined): string {
  const mark = byteOrderMark(bytes);
  const chosen = (source.encoding ?? asked ?? mark ?? declaredEncoding(bytes) ?? 'utf-8').toLowerCase();
  if (chosen === 'utf-16' && mark?.startsWith('utf-16') === true) return mark;
  return chosen;
}

/** Bytes as Latin-1 or ASCII, each byte one character, which `TextDecoder` would read as windows-1252 instead. */
function singleByteText(bytes: Uint8Array, limit: number): string {
  let text = '';
  for (const byte of bytes) {
    if (byte > limit) throw ErrorFactory.create(RangeError, `The byte ${byte} is not in the encoding`);
    text += String.fromCodePoint(byte);
  }
  return text;
}

/** Decodes bytes in an encoding, failing on any byte sequence it does not allow; a byte order mark is left out. */
function decode(bytes: Uint8Array, encoding: string): string {
  if (encoding === 'iso-8859-1' || encoding === 'latin1') return singleByteText(bytes, BYTE_MASK);
  if (encoding === 'us-ascii' || encoding === 'ascii') return singleByteText(bytes, Char.DELETE);
  return new TextDecoder(encoding, { fatal: true }).decode(bytes);
}

/** Raises FOUT1190 for an encoding asked for that is not supported, whether or not the resource's own encoding wins. */
function checkEncoding(asked: string | undefined): void {
  if (asked === undefined) return;
  readingAs(XPathErrorCode.TEXT_NOT_DECODED, `The encoding ${asked} is not supported`, () =>
    decode(new Uint8Array(), asked.toLowerCase())
  );
}

/** A resource's text: as given, or its bytes decoded; FOUT1190 when they do not decode or hold characters XML cannot. */
function textOf(source: ResolvedSource, asked: string | undefined, uri: string): string {
  checkEncoding(asked);
  const bytes = source.bytes ?? new Uint8Array();
  const text =
    source.text ??
    readingAs(XPathErrorCode.TEXT_NOT_DECODED, `${uri} cannot be decoded`, () =>
      decode(bytes, encodingOf(source, bytes, asked))
    );
  if (containsNonChar(text, false))
    return dynamicError(XPathErrorCode.TEXT_NOT_DECODED, `${uri} holds a character XML cannot hold`);
  return text;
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

/** The text a URI, relative to a base URI, names, decoded, read once in an evaluation for each encoding asked for. */
function textAt(
  href: string,
  encoding: string | undefined,
  context: CallContext,
  baseURI: string | undefined
): Awaitable<string> {
  const uri = textURI(href, baseURI);
  return context.environment.resources.answer(`text ${encoding ?? ''} ${uri}`, () =>
    after(sourceAt(uri, XPathErrorCode.TEXT_NOT_READ, context.environment.resources), (source) =>
      textOf(source, encoding, uri)
    )
  );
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

/**
 * What a text function does with what reads the text its URI names, decoded in an encoding when one is given, and with
 * the function's second argument.
 */
type TextImplementation = (
  read: (encoding?: XdmValue) => Awaitable<string>,
  secondArgument: XdmValue | undefined
) => Awaitable<XdmValue>;

/** A function of the text a URI, its first argument, names; `whenEmpty` for no URI. */
function defineTextFunction(
  signature: string,
  implementation: TextImplementation,
  whenEmpty: XdmValue = EMPTY_SEQUENCE
): FunctionDefinition {
  const definition = definePreparedFunction(signature, ({ baseURI }) =>
    propagatingEmpty(
      (href: string, args, context) =>
        implementation((encoding) => textAt(href, optionalString(encoding), context, baseURI), args[1]),
      whenEmpty
    )
  );
  return { ...definition, readsResource: 'text' };
}

/** `fn:unparsed-text`, `fn:unparsed-text-lines` and `fn:unparsed-text-available` (F&O §14.8), and `fn:json-doc` (§17.5). */
export const TEXT_RESOURCE_FUNCTIONS: readonly FunctionDefinition[] = [
  defineTextFunction('fn:unparsed-text($href as xs:string?, $encoding? as xs:string) as xs:string?', (read, encoding) =>
    after(read(encoding), stringResult)
  ),
  defineTextFunction(
    'fn:unparsed-text-lines($href as xs:string?, $encoding? as xs:string) as xs:string*',
    (read, encoding) => after(read(encoding), (text) => stringSequenceOf(linesOf(text)))
  ),
  defineTextFunction(
    'fn:unparsed-text-available($href as xs:string?, $encoding? as xs:string) as xs:boolean',
    (read, encoding) => isAvailable(() => read(encoding)),
    booleanResult(false)
  ),
  defineTextFunction('fn:json-doc($href as xs:string?, $options? as map(*)) as item()?', (read, options) =>
    after(read(), (text) => jsonValue(text, options))
  ),
];
