import { BYTE_BITS, BYTE_VALUES, concatBytes, isAscii, NO_BYTES } from '@/util/bytes';
import {
  Char,
  highSurrogateOf,
  isHighSurrogate,
  isSurrogate,
  lowSurrogateOf,
  SURROGATE_PAIR_LENGTH,
  Unicode,
} from '@/util/chars';
import { ErrorFactory } from '@/util/errors';
import type { Decoder } from './decoder-registry.ts';
import { SINGLE_BYTE_TABLES } from './tables.ts';

/** The value an encoding table gives a byte sequence the encoding leaves undefined: U+FFFF, which no encoding maps to. */
export const UNDEFINED_CHARACTER = 0xff_ff;

/** How many bytes a code unit takes in UTF-32 and in UTF-16. */
const UTF32_UNIT_BYTES = 4;
export const UTF16_UNIT_BYTES = 2;

/** Thrown by exemplar's own decoders at bytes their encoding doesn't allow. */
export class DecodeError extends TypeError {
  /** The text decoded before the bad bytes, so the reader can still report it. */
  readonly decoded: string;

  constructor(encoding: string, decoded: string) {
    super(`The bytes are not legal ${encoding}`);
    this.name = 'DecodeError';
    this.decoded = decoded;
  }
}

/** The bytes a decoder carried over from the last chunk, an incomplete character, followed by the new ones. */
export function withCarry(carry: Uint8Array, bytes: Uint8Array = NO_BYTES): Uint8Array {
  return carry.length === 0 ? bytes : concatBytes(carry, bytes);
}

/** How many bytes are decoded at a time to find the block that holds bad bytes. */
const SEARCH_BLOCK_BYTES = 4096;

/** A fatal native decoder, which keeps U+FEFF for exemplar to handle. */
export function fatalDecoder(label: string): TextDecoder {
  return new TextDecoder(label, { fatal: true, ignoreBOM: true });
}

/**
 * The text before the first bytes a fatal decoder refuses: what it gives for the longest start of
 * `bytes` it decodes without failing.
 */
function textBeforeBadBytes(bytes: Uint8Array, label: string): string {
  let text = '';
  let pos = 0;
  // Whole blocks up to the one that holds the bad bytes, then that block a byte at a time.
  for (const blockSize of [SEARCH_BLOCK_BYTES, 1]) {
    try {
      const decoder = fatalDecoder(label);
      decoder.decode(bytes.subarray(0, pos), { stream: true });
      for (; pos < bytes.length; pos += blockSize)
        text += decoder.decode(bytes.subarray(pos, pos + blockSize), { stream: true });
    } catch {
      // The decoder is spent; the next one reads up to here again.
    }
  }
  return text;
}

/** Turns code units into a string, a block at a time, natively, U+FEFF included. */
const UTF16_DECODER = new TextDecoder('utf-16le', { ignoreBOM: true });

/** Decodes ASCII natively: UTF-8 reads it as every ASCII-compatible encoding does, and every runtime has it. */
const ASCII_DECODER = new TextDecoder();

/** The first `length` code units of `units` as a string. */
function unitsToString(units: Uint16Array, length: number): string {
  return UTF16_DECODER.decode(units.subarray(0, length));
}

/** A decoder for a single-byte encoding, by its table; a byte the table leaves undefined is an error. */
export class SingleByteDecoder implements Decoder {
  readonly #name: string;
  /** The code unit each byte decodes to. */
  readonly #table: Uint16Array;
  /** Whether ASCII bytes decode to themselves, so that ASCII text can be decoded natively. */
  readonly #asciiCompatible: boolean;
  /** Whether the table has no character above U+00FF. */
  readonly isLatin1: boolean;

  /** `table` holds the characters of the bytes from 0x80 for an ASCII-compatible encoding, or of every byte. */
  constructor(name: string, table: string) {
    this.#name = name;
    this.#table = new Uint16Array(BYTE_VALUES);
    // Bytes before the table's first, ASCII in an ASCII-compatible encoding, decode to themselves.
    const firstTableByte = BYTE_VALUES - table.length;
    this.#asciiCompatible = firstTableByte >= Char.NON_ASCII;
    for (let byte = 0; byte < BYTE_VALUES; byte++) {
      // eslint-disable-next-line prefer-code-point -- table entries are 16-bit units
      this.#table[byte] = byte < firstTableByte ? byte : table.charCodeAt(byte - firstTableByte);
    }
    this.isLatin1 = this.#table.every((unit) => unit <= Char.LATIN_1_LAST || unit === UNDEFINED_CHARACTER);
  }

  decode(bytes?: Uint8Array): string {
    if (bytes === undefined) return '';
    if (this.#asciiCompatible && isAscii(bytes)) return ASCII_DECODER.decode(bytes);
    const table = this.#table;
    const units = new Uint16Array(bytes.length);
    for (let i = 0; i < bytes.length; i++) {
      const unit = table[bytes[i] as number] as number;
      if (unit === UNDEFINED_CHARACTER) throw ErrorFactory.create(DecodeError, this.#name, unitsToString(units, i));
      units[i] = unit;
    }
    return unitsToString(units, bytes.length);
  }
}

/** The order of a 32-bit unit's bytes, most significant first: 1234 is big-endian, 4321 little-endian. */
export type ByteOrder = '1234' | '4321' | '2143' | '3412';

/** A decoder for UTF-32 and UCS-4 in any byte order; surrogates and values above U+10FFFF are an error. */
export class Utf32Decoder implements Decoder {
  readonly #name: string;
  /** How far each of a unit's four bytes, in order, shifts up into its value. */
  readonly #shifts: readonly number[];
  #carry = NO_BYTES;

  constructor(name: string, order: ByteOrder) {
    this.#name = name;
    // Each byte shifts up past the bytes below it: byte 1 past three, byte 4 past none.
    this.#shifts = order.split('').map((digit) => (UTF32_UNIT_BYTES - Number(digit)) * BYTE_BITS);
  }

  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string {
    const input = withCarry(this.#carry, bytes);
    const wholeUnitsEnd = input.length - (input.length % UTF32_UNIT_BYTES);
    this.#carry = input.slice(wholeUnitsEnd);
    const text = this.#decodeWholeUnits(input, wholeUnitsEnd);
    if (options?.stream !== true && this.#carry.length > 0) throw ErrorFactory.create(DecodeError, this.#name, text);
    return text;
  }

  /** Decodes the whole units before `end`; a surrogate or a value above U+10FFFF is an error. */
  #decodeWholeUnits(input: Uint8Array, end: number): string {
    const [shift1, shift2, shift3, shift4] = this.#shifts as [number, number, number, number];
    // Room for two UTF-16 code units per character, as a surrogate pair needs.
    const units = new Uint16Array((end / UTF32_UNIT_BYTES) * SURROGATE_PAIR_LENGTH);
    let length = 0;
    for (let pos = 0; pos < end;) {
      // Reads the unit's four bytes in turn, unsigned, so a top byte of 0x80 or more makes the value too large.
      const codePoint =
        (((input[pos++] as number) << shift1) |
          ((input[pos++] as number) << shift2) |
          ((input[pos++] as number) << shift3) |
          ((input[pos++] as number) << shift4)) >>>
        0;
      if (codePoint > Unicode.LAST_CODE_POINT || isSurrogate(codePoint)) {
        throw ErrorFactory.create(DecodeError, this.#name, unitsToString(units, length));
      }
      if (codePoint >= Unicode.SUPPLEMENTARY_FIRST) {
        units[length++] = highSurrogateOf(codePoint);
        units[length++] = lowSurrogateOf(codePoint);
      } else {
        units[length++] = codePoint;
      }
    }
    return unitsToString(units, length);
  }
}

/**
 * A decoder that runs on a fatal `TextDecoder`, which decodes each chunk whole: runtimes decode whole input faster
 * than a stream, and into more compact strings. A character split between chunks waits here for the rest of its bytes.
 * At bad bytes it reports the text before them, as exemplar's own decoders do.
 */
abstract class NativeDecoder implements Decoder {
  /** The encoding, in lower case as `TextDecoder` finds it fastest. */
  readonly #label: string;
  readonly #native: TextDecoder;
  #carry = NO_BYTES;
  /** Whether everything decoded so far is known to be Latin-1: true while it is all ASCII, in UTF-8. */
  isLatin1 = true;

  constructor(label: string) {
    this.#label = label;
    this.#native = fatalDecoder(label);
  }

  /** How many bytes at the end of `bytes` start a character that the bytes don't finish. */
  protected abstract bytesRemaining(bytes: Uint8Array): number;

  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string {
    const input = withCarry(this.#carry, bytes);
    const end = options?.stream === true ? input.length - this.bytesRemaining(input) : input.length;
    this.#carry = end === input.length ? NO_BYTES : input.slice(end);
    const whole = input.subarray(0, end);
    try {
      const text = this.#native.decode(whole);
      // Only ASCII takes as many characters as bytes.
      this.isLatin1 &&= text.length === whole.length;
      return text;
    } catch {
      this.isLatin1 = false;
      throw ErrorFactory.create(DecodeError, this.#label.toUpperCase(), textBeforeBadBytes(whole, this.#label));
    }
  }
}

/** UTF-16 in either byte order. */
export class Utf16Decoder extends NativeDecoder {
  /** Where a code unit's high byte is among its two. */
  readonly #highByteOffset: number;

  constructor(label: 'utf-16le' | 'utf-16be') {
    super(label);
    this.#highByteOffset = label === 'utf-16le' ? 1 : 0;
  }

  protected bytesRemaining(bytes: Uint8Array): number {
    const partialUnitLength = bytes.length % UTF16_UNIT_BYTES;
    const lastUnit = bytes.length - partialUnitLength - UTF16_UNIT_BYTES;
    const high = bytes[lastUnit + this.#highByteOffset];
    // A high surrogate waits for the low one, and its high byte alone tells it.
    return high !== undefined && isHighSurrogate(high << BYTE_BITS)
      ? partialUnitLength + UTF16_UNIT_BYTES
      : partialUnitLength;
  }
}

/** The first lead bytes of UTF-8's two-, three- and four-byte characters, in turn, and the last lead byte of all. */
// eslint-disable-next-line no-magic-numbers -- the lead bytes Unicode's UTF-8 table gives
const UTF8_FIRST_LEADS = [0xc2, 0xe0, 0xf0] as const;
const UTF8_LAST_LEAD = 0xf4;
/** The two bits that mark a UTF-8 continuation byte, and the mask that reads them. */
const UTF8_CONTINUATION_BITS = 0x80;
const UTF8_CONTINUATION_MASK = 0xc0;

/** How many bytes the UTF-8 character that a byte starts takes; 1 for a byte that starts no longer one. */
function utf8CharacterLength(lead: number): number {
  let length = 1;
  if (lead > UTF8_LAST_LEAD) return length;
  for (const firstLead of UTF8_FIRST_LEADS) if (lead >= firstLead) length++;
  return length;
}

/** UTF-8. */
export class Utf8Decoder extends NativeDecoder {
  constructor() {
    super('utf-8');
  }

  protected bytesRemaining(bytes: Uint8Array): number {
    const longest = Math.min(bytes.length, UTF8_FIRST_LEADS.length);
    for (let bytesFromEnd = 1; bytesFromEnd <= longest; bytesFromEnd++) {
      const byte = bytes[bytes.length - bytesFromEnd] as number;
      // The last byte that is not a continuation byte starts the last character.
      const startsCharacter = (byte & UTF8_CONTINUATION_MASK) !== UTF8_CONTINUATION_BITS;
      if (startsCharacter) return utf8CharacterLength(byte) > bytesFromEnd ? bytesFromEnd : 0;
    }
    return 0;
  }
}

/** Whether everything a decoder has decoded is known to be Latin-1, as only exemplar's own decoders can tell. */
export function isLatin1(decoder: Decoder): boolean {
  return (decoder instanceof NativeDecoder || decoder instanceof SingleByteDecoder) && decoder.isLatin1;
}

/** A factory for each single-byte table's decoder, by the encoding's canonical name. */
export const SINGLE_BYTE_DECODERS: Readonly<Record<string, () => Decoder>> = Object.fromEntries(
  Object.entries(SINGLE_BYTE_TABLES).map(([name, table]) => [name, () => new SingleByteDecoder(name, table)])
);

/** Whether a canonical encoding name is an EBCDIC code page exemplar decodes; their tables cover every byte. */
export function isEbcdic(name: string): boolean {
  return SINGLE_BYTE_TABLES[name]?.length === BYTE_VALUES;
}
