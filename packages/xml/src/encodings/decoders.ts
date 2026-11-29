import { SINGLE_BYTE_TABLES } from '@/encodings/tables';
import type { Decoder } from '@/input/decoders';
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

// Module-level constants, so V8 can inline them.
const { SUPPLEMENTARY_FIRST, LAST_CODE_POINT } = Unicode;
const { NON_ASCII } = Char;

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

/**
 * The text before the first bytes a fatal `TextDecoder` refuses: what a streaming decoder made by
 * `fatalDecoder` gives for the longest start of `bytes` it decodes without failing.
 */
function textBeforeBadBytes(bytes: Uint8Array, fatalDecoder: () => TextDecoder): string {
  // Whole blocks, up to the one that holds the bad bytes.
  let text = '';
  let blockStart = 0;
  try {
    const decoder = fatalDecoder();
    for (; blockStart < bytes.length; blockStart += SEARCH_BLOCK_BYTES) {
      text += decoder.decode(bytes.subarray(blockStart, blockStart + SEARCH_BLOCK_BYTES), { stream: true });
    }
  } catch {
    // The decoder is spent; another reads up to the block again, then the block a byte at a time.
  }
  try {
    const decoder = fatalDecoder();
    decoder.decode(bytes.subarray(0, blockStart), { stream: true });
    for (let i = blockStart; i < bytes.length; i++) text += decoder.decode(bytes.subarray(i, i + 1), { stream: true });
  } catch {
    // The byte the decoder refused ends the text.
  }
  return text;
}

/** Turns code units into a string, a block at a time, natively. */
const UTF16_DECODER = new TextDecoder('utf-16le');

/** Decodes ASCII natively: UTF-8 reads it as every ASCII-compatible encoding does, and every runtime has it. */
const ASCII_DECODER = new TextDecoder();

/** The first `length` code units of `units` as a string. */
function unitsToString(units: Uint16Array, length: number): string {
  return UTF16_DECODER.decode(units.subarray(0, length));
}

/** A decoder for a single-byte encoding, by its table; a byte the table leaves undefined is an error. */
class SingleByteDecoder implements Decoder {
  readonly #name: string;
  /** The code unit each byte decodes to. */
  readonly #table: Uint16Array;
  /** Whether ASCII bytes decode to themselves, so that ASCII text can be decoded natively. */
  readonly #asciiCompatible: boolean;

  /** `table` holds the characters of the bytes from 0x80 for an ASCII-compatible encoding, or of every byte. */
  constructor(name: string, table: string) {
    this.#name = name;
    this.#table = new Uint16Array(BYTE_VALUES);
    // Bytes before the table's first, ASCII in an ASCII-compatible encoding, decode to themselves.
    const firstTableByte = BYTE_VALUES - table.length;
    this.#asciiCompatible = firstTableByte >= NON_ASCII;
    for (let byte = 0; byte < BYTE_VALUES; byte++) {
      // eslint-disable-next-line prefer-code-point -- table entries are 16-bit units
      this.#table[byte] = byte < firstTableByte ? byte : table.charCodeAt(byte - firstTableByte);
    }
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
      if (codePoint > LAST_CODE_POINT || isSurrogate(codePoint)) {
        throw ErrorFactory.create(DecodeError, this.#name, unitsToString(units, length));
      }
      if (codePoint >= SUPPLEMENTARY_FIRST) {
        units[length++] = highSurrogateOf(codePoint);
        units[length++] = lowSurrogateOf(codePoint);
      } else {
        units[length++] = codePoint;
      }
    }
    return unitsToString(units, length);
  }
}

/** UTF-16 through a fatal `TextDecoder`; at bad bytes it reports the text before them, as exemplar's own decoders do. */
export class Utf16Decoder implements Decoder {
  readonly #name: 'UTF-16LE' | 'UTF-16BE';
  readonly #littleEndian: boolean;
  readonly #native: TextDecoder;
  #carry = NO_BYTES;

  constructor(name: 'UTF-16LE' | 'UTF-16BE') {
    this.#name = name;
    this.#littleEndian = name === 'UTF-16LE';
    this.#native = this.#createNative();
  }

  /** A fatal native decoder in this decoder's byte order, which keeps U+FEFF. */
  #createNative(): TextDecoder {
    return new TextDecoder(this.#littleEndian ? 'utf-16le' : 'utf-16be', { fatal: true, ignoreBOM: true });
  }

  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string {
    const input = withCarry(this.#carry, bytes);
    let end = input.length;
    if (options?.stream === true) {
      // An odd byte, or a high surrogate, waits for the rest of its character in the next chunk.
      end -= end % UTF16_UNIT_BYTES;
      const lastUnit = end - UTF16_UNIT_BYTES;
      if (lastUnit >= 0 && isHighSurrogate(this.#codeUnitAt(input, lastUnit))) end = lastUnit;
    }
    this.#carry = input.slice(end);
    const whole = input.subarray(0, end);
    try {
      return this.#native.decode(whole);
    } catch {
      throw ErrorFactory.create(
        DecodeError,
        this.#name,
        textBeforeBadBytes(whole, () => this.#createNative())
      );
    }
  }

  /** The code unit whose two bytes start at `pos`, in this decoder's byte order. */
  #codeUnitAt(bytes: Uint8Array, pos: number): number {
    const first = bytes[pos] as number;
    const second = bytes[pos + 1] as number;
    return this.#littleEndian ? first | (second << BYTE_BITS) : (first << BYTE_BITS) | second;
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

/** How many bytes at the end of `bytes` start a UTF-8 character that the bytes don't finish. */
function unfinishedUtf8Length(bytes: Uint8Array): number {
  const longest = Math.min(bytes.length, UTF8_FIRST_LEADS.length);
  for (let held = 1; held <= longest; held++) {
    const byte = bytes[bytes.length - held] as number;
    // The last byte that is not a continuation byte starts the last character.
    if ((byte & UTF8_CONTINUATION_MASK) !== UTF8_CONTINUATION_BITS) return utf8CharacterLength(byte) > held ? held : 0;
  }
  return 0;
}

/** A fatal native UTF-8 decoder, which keeps U+FEFF. */
function createNativeUtf8(): TextDecoder {
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
}

/**
 * UTF-8 through a fatal `TextDecoder`, which decodes each chunk whole: runtimes decode whole input faster than
 * a stream, and into more compact strings. A character split between chunks waits here for the rest of its bytes.
 * At bad bytes it reports the text before them, as exemplar's own decoders do.
 */
export class Utf8Decoder implements Decoder {
  readonly #native = createNativeUtf8();
  #carry = NO_BYTES;

  decode(bytes?: Uint8Array, options?: { stream?: boolean }): string {
    const input = withCarry(this.#carry, bytes);
    const end = options?.stream === true ? input.length - unfinishedUtf8Length(input) : input.length;
    this.#carry = end === input.length ? NO_BYTES : input.slice(end);
    const whole = input.subarray(0, end);
    try {
      return this.#native.decode(whole);
    } catch {
      throw ErrorFactory.create(DecodeError, 'UTF-8', textBeforeBadBytes(whole, createNativeUtf8));
    }
  }
}

/** A factory for each single-byte table's decoder, by the encoding's canonical name. */
export const SINGLE_BYTE_DECODERS: Readonly<Record<string, () => Decoder>> = Object.fromEntries(
  Object.entries(SINGLE_BYTE_TABLES).map(([name, table]) => [name, () => new SingleByteDecoder(name, table)])
);

/** Whether a canonical encoding name is an EBCDIC code page exemplar decodes; their tables cover every byte. */
export function isEbcdic(name: string): boolean {
  return SINGLE_BYTE_TABLES[name]?.length === BYTE_VALUES;
}
