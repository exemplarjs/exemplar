import { BYTE_VALUES, HEX_DIGITS_PER_BYTE, Radix, upperHex } from '@exemplarjs/xml/internal';

/** The lexical form of `xs:hexBinary`: pairs of hexadecimal digits. */
const HEX_LEXICAL = /^(?:[0-9a-fA-F]{2})*$/;

/** The pieces of `xs:base64Binary`'s grammar (XML Schema Part 2, §3.2.16), named as it names them. */
const B64 = '[A-Za-z0-9+/]';
const B64S = `${B64} ?`;
/** The characters that may come before one `=`, and before two, which leave the unused bits zero. */
const B16S = '[AEIMQUYcgkosw048] ?';
const B04S = '[AQgw] ?';

/** The lexical form of `xs:base64Binary` once collapsed: groups of four, single spaces allowed between characters. */
const BASE64_LEXICAL = new RegExp(
  `^(?:(?:${B64S}){4})*(?:(?:${B64S}){3}${B64}|(?:${B64S}){2}${B16S}=|${B64S}${B04S}= ?=)?$`
);

/** The bytes a lexical form of `xs:hexBinary` names, or undefined when it is not one. */
export function parseHex(text: string): Uint8Array | undefined {
  if (!HEX_LEXICAL.test(text)) return undefined;
  const bytes = new Uint8Array(text.length / HEX_DIGITS_PER_BYTE);
  for (let i = 0; i < bytes.length; i++) {
    const start = i * HEX_DIGITS_PER_BYTE;
    bytes[i] = Number.parseInt(text.slice(start, start + HEX_DIGITS_PER_BYTE), Radix.HEXADECIMAL);
  }
  return bytes;
}

/** Each byte's two upper-case hexadecimal digits, by its value. */
const HEX_OF_BYTE = Array.from({ length: BYTE_VALUES }, (_, byte) => upperHex(byte, HEX_DIGITS_PER_BYTE));

/** Bytes as the canonical form of `xs:hexBinary`: upper-case hexadecimal digits. */
export function formatHex(bytes: Uint8Array): string {
  let hex = '';
  for (const byte of bytes) hex += HEX_OF_BYTE[byte] as string;
  return hex;
}

/** The bytes a collapsed lexical form of `xs:base64Binary` names, or undefined when it is not one. */
export function parseBase64(text: string): Uint8Array | undefined {
  if (!BASE64_LEXICAL.test(text)) return undefined;
  // eslint-disable-next-line prefer-code-point -- reads bytes from a binary string
  return Uint8Array.from(atob(text), (character) => character.charCodeAt(0));
}

/** Bytes as the canonical form of `xs:base64Binary`: no whitespace, padded with `=`. */
export function formatBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCodePoint(byte);
  return btoa(binary);
}

/** Negative, zero or positive as one byte sequence sorts before, equal to or after another, byte by byte. */
export function compareBytes(a: Uint8Array, b: Uint8Array): number {
  const length = Math.min(a.length, b.length);
  for (let i = 0; i < length; i++) {
    const difference = (a[i] as number) - (b[i] as number);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return Math.sign(a.length - b.length);
}
