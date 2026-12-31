import { ErrorCode } from '@/errors/codes';
import { couldStartDeclaration, DECLARATION_START_LENGTH, startsWithDeclaration } from '@/tokenizer/declaration';
import { XML_DECLARATION_OPEN_LENGTH } from '@/tokenizer/syntax';
import { BYTE_ORDER_MARK, startsWithBytes } from '@/util/bytes';
import { Char } from '@/util/chars';
import { canonicalEncoding } from './decoder-registry.ts';
import { isEbcdic, SingleByteDecoder } from './decoders.ts';
import { SINGLE_BYTE_TABLES } from './tables.ts';

/** The four-byte encodings, by byte order. */
type Utf32Encoding = 'utf-32be' | 'utf-32le' | 'x-ucs-4-2143' | 'x-ucs-4-3412';

/** The byte order or ASCII-compatibility the first bytes show, or EBCDIC. */
type EncodingFamily = 'utf-16le' | 'utf-16be' | Utf32Encoding | 'ascii' | 'ebcdic';

/** What the first bytes of a document say about its encoding. */
export interface EncodingDetection {
  /** The encoding a byte-order mark at the start shows, if there is one. */
  readonly byteOrderMark?: 'utf-8' | 'utf-16le' | 'utf-16be' | Utf32Encoding;
  /** How many bytes that mark takes, which decoding skips; 0 without one. */
  readonly byteOrderMarkLength: number;
  /** The byte order or ASCII compatibility the first bytes show. */
  readonly family: EncodingFamily;
  /** The encoding supplied from outside, such as an HTTP charset. */
  readonly externalEncoding?: string;
  /** The canonical name of the decoder to use. */
  readonly decoderName: string;
}

/** A zero byte, which pads a character to the width of UTF-16 or UTF-32. */
const ZERO_BYTE = 0x00;

/** The bytes EBCDIC writes for the characters of `<?xm` and `?>`. */
const EbcdicByte = { LESS_THAN: 0x4c, QUESTION: 0x6f, LOWER_X: 0xa7, LOWER_M: 0x94, GREATER_THAN: 0x6e } as const;

/** Bytes a document may start with, and what they show. */
interface Signature<T> {
  /** The bytes, in order. */
  readonly bytes: readonly number[];
  /** The encoding of a document that starts with them. */
  readonly encoding: T;
}

const { UTF8, UTF16BE, UTF16LE } = BYTE_ORDER_MARK;

/** The byte-order marks, UTF-32's being UTF-16's with two zero bytes; the four-byte ones first, as FF FE 00 00 cannot begin UTF-16, which forbids NUL. */
const BYTE_ORDER_MARKS: readonly Signature<NonNullable<EncodingDetection['byteOrderMark']>>[] = [
  { bytes: [ZERO_BYTE, ZERO_BYTE, ...UTF16BE], encoding: 'utf-32be' },
  { bytes: [...UTF16LE, ZERO_BYTE, ZERO_BYTE], encoding: 'utf-32le' },
  { bytes: [ZERO_BYTE, ZERO_BYTE, ...UTF16LE], encoding: 'x-ucs-4-2143' },
  { bytes: [...UTF16BE, ZERO_BYTE, ZERO_BYTE], encoding: 'x-ucs-4-3412' },
  { bytes: UTF8, encoding: 'utf-8' },
  { bytes: UTF16BE, encoding: 'utf-16be' },
  { bytes: UTF16LE, encoding: 'utf-16le' },
];

/** How each family writes a leading `<`, or EBCDIC the whole `<?xm` (Appendix F.1); UTF-32's before UTF-16's, as XML forbids NUL. */
const FAMILY_SIGNATURES: readonly Signature<EncodingFamily>[] = [
  { bytes: [ZERO_BYTE, ZERO_BYTE, ZERO_BYTE, Char.LESS_THAN], encoding: 'utf-32be' },
  { bytes: [Char.LESS_THAN, ZERO_BYTE, ZERO_BYTE, ZERO_BYTE], encoding: 'utf-32le' },
  { bytes: [ZERO_BYTE, ZERO_BYTE, Char.LESS_THAN, ZERO_BYTE], encoding: 'x-ucs-4-2143' },
  { bytes: [ZERO_BYTE, Char.LESS_THAN, ZERO_BYTE, ZERO_BYTE], encoding: 'x-ucs-4-3412' },
  { bytes: [EbcdicByte.LESS_THAN, EbcdicByte.QUESTION, EbcdicByte.LOWER_X, EbcdicByte.LOWER_M], encoding: 'ebcdic' },
  { bytes: [ZERO_BYTE, Char.LESS_THAN], encoding: 'utf-16be' },
  { bytes: [Char.LESS_THAN, ZERO_BYTE], encoding: 'utf-16le' },
];

/** The most bytes a signature takes, and so the most detection waits for before it decides. */
const SIGNATURE_LENGTH = 4;

/** The bytes a signature can start with. */
const SIGNATURE_STARTS: ReadonlySet<number> = new Set(
  [...BYTE_ORDER_MARKS, ...FAMILY_SIGNATURES].map(({ bytes }) => bytes[0] as number)
);

/** The first of `signatures` the head starts with, if any. */
function matchSignature<T>(head: Uint8Array, signatures: readonly Signature<T>[]): Signature<T> | undefined {
  return signatures.find(({ bytes }) => startsWithBytes(head, bytes));
}

/** An encoding declaration, with the name in it (§4.3.3). */
const ENCODING_DECLARATION = /\sencoding\s*=\s*["']([A-Za-z][\w.-]*)["']/;

const IBM037_TABLE = SINGLE_BYTE_TABLES['ibm037'] as string;

/** IBM1026 writes `"` at 0xFC, where IBM037_TABLE writes it at 0x7F. */
const IBM1026_QUOTE = 0xfc;

/** Reads the characters of an XML declaration in every EBCDIC page: IBM037_TABLE, with IBM1026's `"` too. */
const EBCDIC_DECODER = new SingleByteDecoder(
  'EBCDIC',
  `${IBM037_TABLE.slice(0, IBM1026_QUOTE)}"${IBM037_TABLE.slice(IBM1026_QUOTE + 1)}`
);

/** Reads the characters of an XML declaration in every ASCII-compatible encoding, whatever its other bytes stand for. */
const LATIN_1_DECODER = new SingleByteDecoder('ISO-8859-1', SINGLE_BYTE_TABLES['iso-8859-1'] as string);

/** Reads the first `end` bytes of the head, or all when there are fewer, as the characters of a declaration. */
function headAsText(head: Uint8Array, end: number, inEbcdic: boolean): string {
  return (inEbcdic ? EBCDIC_DECODER : LATIN_1_DECODER).decode(head.subarray(0, end));
}

/** The index of the `?>` that ends the declaration, searching from `from`; -1 if it is not yet read. */
function findDeclarationEnd(head: Uint8Array, from: number, inEbcdic: boolean): number {
  const question = inEbcdic ? EbcdicByte.QUESTION : Char.QUESTION;
  const greater = inEbcdic ? EbcdicByte.GREATER_THAN : Char.GREATER_THAN;
  for (let i = head.indexOf(question, from); i !== -1; i = head.indexOf(question, i + 1)) {
    if (head[i + 1] === greater) return i;
  }
  return -1;
}

/** Reads the `encoding` of an XML declaration in ASCII or EBCDIC, its end searched for from `from`; null if not yet read. */
function declaredEncodingInHead(head: Uint8Array, inEbcdic: boolean, from: number): string | undefined | null {
  const start = headAsText(head, DECLARATION_START_LENGTH, inEbcdic);
  // Too few bytes to tell whether `<?xml` and its whitespace begin the document.
  if (start.length < DECLARATION_START_LENGTH) return couldStartDeclaration(start) ? null : undefined;
  if (!startsWithDeclaration(start)) return undefined;
  // The closing `?>` can come straight after `<?xml`, as in `<?xml?>`.
  const end = findDeclarationEnd(head, Math.max(from, XML_DECLARATION_OPEN_LENGTH), inEbcdic);
  if (end === -1) return null;
  return ENCODING_DECLARATION.exec(headAsText(head, end, inEbcdic))?.[1];
}

/** Detects a byte-order mark at the start of the head, and so the encoding. */
function detectByteOrderMark(head: Uint8Array): EncodingDetection | undefined {
  const mark = matchSignature(head, BYTE_ORDER_MARKS);
  if (mark === undefined) return undefined;
  const { bytes, encoding } = mark;
  // UTF-8 is ASCII-compatible; the other marks give their own byte order.
  const family = encoding === 'utf-8' ? 'ascii' : encoding;
  return { byteOrderMark: encoding, byteOrderMarkLength: bytes.length, family, decoderName: encoding };
}

/** Whether fewer than four bytes may still begin a byte-order mark, or `<` in a form other than ASCII's. */
function mayNeedMoreBytes(head: Uint8Array): boolean {
  const [first, second] = head;
  // `<` may still be UTF-16LE or UTF-32LE only while a zero byte may follow it.
  if (first === Char.LESS_THAN) return second === undefined || second === ZERO_BYTE;
  return first === undefined || SIGNATURE_STARTS.has(first);
}

/**
 * Detects the encoding as XML 1.0 §4.3.3 and Appendix F say, with RFC 7303's precedence for a BOM.
 * Returns undefined when more bytes are needed; the first `bytesSearched` bytes need no search for the declaration's end again.
 */
export function detectEncoding(head: Uint8Array, final: true, externalEncoding?: string): EncodingDetection;
export function detectEncoding(
  head: Uint8Array,
  final: boolean,
  externalEncoding?: string,
  bytesSearched?: number
): EncodingDetection | undefined;
export function detectEncoding(
  head: Uint8Array,
  final: boolean,
  externalEncoding?: string,
  bytesSearched = 0
): EncodingDetection | undefined {
  if (head.length < SIGNATURE_LENGTH && !final && mayNeedMoreBytes(head)) return undefined;
  const byteOrderMark = detectByteOrderMark(head);
  if (byteOrderMark) return byteOrderMark;
  const family = matchSignature(head, FAMILY_SIGNATURES)?.encoding ?? 'ascii';
  if (externalEncoding !== undefined) {
    const name = canonicalEncoding(externalEncoding);
    return { byteOrderMarkLength: 0, family, externalEncoding: name, decoderName: decoderNameFor(name, family) };
  }
  if (family !== 'ascii' && family !== 'ebcdic') return { byteOrderMarkLength: 0, family, decoderName: family };
  return detectFromDeclaration(head, family, final, bytesSearched);
}

/** Detects ASCII-compatible or EBCDIC bytes by the declaration in them; undefined while its end may be still to come. */
function detectFromDeclaration(
  head: Uint8Array,
  family: 'ascii' | 'ebcdic',
  final: boolean,
  bytesSearched: number
): EncodingDetection | undefined {
  // `?` may end the bytes searched before, with its `>` among the new ones.
  const declared = declaredEncodingInHead(head, family === 'ebcdic', bytesSearched - 1);
  if (declared === null && !final) return undefined;
  const fallback = family === 'ebcdic' ? 'ibm037' : 'utf-8';
  const name = declared ? canonicalEncoding(declared) : fallback;
  // A declaration that does not fit the first bytes is decoded as they show, so the check can report the mismatch.
  return { byteOrderMarkLength: 0, family, decoderName: matchesFamily(name, family) ? name : fallback };
}

/** The name of the decoder for text read whole: for the encoding named, whatever its byte-order mark, else for the one its first bytes show. */
export function decoderNameForText(bytes: Uint8Array, named: string | undefined): string {
  const { decoderName, family } = detectEncoding(bytes, true, named);
  return named === undefined ? decoderName : decoderNameFor(canonicalEncoding(named), family);
}

/** The name of the decoder for an encoding, by its canonical name: UTF-16 and UTF-32 take their byte order from the first bytes. */
function decoderNameFor(name: string, family: EncodingFamily): string {
  if (name === 'utf-16') return family === 'utf-16le' ? 'utf-16le' : 'utf-16be';
  if (name !== 'utf-32') return name;
  return isUtf32Family(family) ? family : 'utf-32be';
}

/** A problem with the declared encoding, and how serious it is. */
export interface EncodingProblem {
  readonly code: ErrorCode;
  readonly message: string;
  /** Whether it is a fatal error, an error or a warning. */
  readonly level: 'fatal' | 'error' | 'warn';
}

/** Whether an encoding writes ASCII characters as their ASCII bytes, as all but UTF-16, UTF-32 and EBCDIC do. */
function isAsciiCompatible(name: string): boolean {
  return !/^(?:utf-16(?:[lb]e)?$|utf-32|x-ucs-4)/.test(name) && !isEbcdic(name);
}

/** Whether a family is one of the four-byte byte orders. */
function isUtf32Family(family: EncodingFamily): boolean {
  return family === 'utf-32be' || family === 'utf-32le' || family === 'x-ucs-4-2143' || family === 'x-ucs-4-3412';
}

/** Whether a document can be in the encoding it declares, going by what its first bytes show. */
function matchesFamily(declared: string, family: EncodingFamily, byteOrderMark?: string): boolean {
  if (family === 'ebcdic') return isEbcdic(declared);
  if (family === 'ascii') return byteOrderMark === 'utf-8' ? declared === 'utf-8' : isAsciiCompatible(declared);
  // UTF-16 and the four-byte encodings may be declared with or without their byte order.
  return declared === family || declared === (isUtf32Family(family) ? 'utf-32' : 'utf-16');
}

/** What messages call the encoding the first bytes show. */
function detectedName({ family, byteOrderMark }: EncodingDetection): string {
  if (family === 'ebcdic') return 'EBCDIC';
  if (family !== 'ascii') return family;
  return byteOrderMark === undefined ? 'an ASCII-compatible encoding' : 'UTF-8';
}

/** Checks an encoding supplied from outside against the declaration: a conflict is only worth a warning (RFC 7303 §3.2). */
function checkExternal(
  detection: EncodingDetection,
  declaredEncoding: string | undefined
): EncodingProblem | undefined {
  const declared = declaredEncoding === undefined ? undefined : canonicalEncoding(declaredEncoding);
  if (declared === undefined || declared === detection.externalEncoding || detection.byteOrderMark !== undefined)
    return undefined;
  const message = `The encoding supplied from outside, ${detection.externalEncoding}, overrides the declared ${declaredEncoding}`;
  return { code: ErrorCode.ENCODING_CONFLICT, message, level: 'warn' };
}

/** Checks the encoding the XML declaration names against what detection found (§4.3.3, Appendix F, RFC 7303). */
export function checkDeclaredEncoding(
  detection: EncodingDetection | undefined,
  declaredEncoding: string | undefined
): EncodingProblem | undefined {
  if (detection === undefined) return undefined;
  if (detection.externalEncoding !== undefined) return checkExternal(detection, declaredEncoding);
  if (declaredEncoding === undefined) {
    if (detection.decoderName === 'utf-8' || detection.byteOrderMark !== undefined) return undefined;
    const message = `A document in ${detection.decoderName} without a byte-order mark must declare its encoding`;
    return { code: ErrorCode.ENCODING_UNDECLARED, message, level: 'fatal' };
  }
  const declared = canonicalEncoding(declaredEncoding);
  if (!matchesFamily(declared, detection.family, detection.byteOrderMark)) {
    const message = `The document is in ${detectedName(detection)} but declares ${declaredEncoding}`;
    return { code: ErrorCode.ENCODING_MISMATCH, message, level: 'fatal' };
  }
  if (declared !== 'utf-16' || detection.byteOrderMark !== undefined) return undefined;
  const message = 'A document declared as UTF-16 must begin with a byte-order mark';
  return { code: ErrorCode.ENCODING_UTF16_WITHOUT_BOM, message, level: 'error' };
}
