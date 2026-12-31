import { CODE_UNIT_HEX_DIGITS, containsNonChar, isChar, upperHex } from '@exemplarjs/xml/internal';
import type { StringDecoder } from './json-parser.ts';

/** The one-letter escapes, by the characters they are written for. */
const SHORT_ESCAPES: Readonly<Record<string, string>> = {
  '"': String.raw`\"`,
  '\\': String.raw`\\`,
  '/': String.raw`\/`,
  '\b': String.raw`\b`,
  '\f': String.raw`\f`,
  '\n': String.raw`\n`,
  '\r': String.raw`\r`,
  '\t': String.raw`\t`,
};

/** A JSON escape after its backslash, as regular expression source: a one-letter escape or `uXXXX`. */
export const ESCAPE_BODY = String.raw`(?:["\\/bfnrt]|u[\dA-Fa-f]{4})`;
/** The characters besides backslashes written as escapes, as regular expression class source: quotes, solidi and the controls. */
export const ESCAPED_CHARACTERS = String.raw`"/\u0000-\u001F\u007F-\u009F`;

/** The characters written as escapes in a string that holds none: backslashes and the escaped characters. */
const NEEDS_ESCAPE = new RegExp(String.raw`[\\${ESCAPED_CHARACTERS}]`, 'g');

/**
 * What decoding looks at in a string's raw content, as it is written: an escape, a surrogate pair's two as one, and any
 * control, lone surrogate or U+FFFE or U+FFFF; every other character stands for itself.
 */
const ESCAPE_OR_SPECIAL = new RegExp(
  String.raw`\\u[Dd][89ABab][\dA-Fa-f]{2}\\u[Dd][C-Fc-f][\dA-Fa-f]{2}|\\${ESCAPE_BODY}|` +
    String.raw`[\u0000-\u001F\u007F-\u009F\uD800-\uDFFF\uFFFE\uFFFF]`,
  'gu'
);
/** The characters `escape: true` writes as escapes besides those XML cannot hold: backslashes and the C0 and C1 controls. */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const BACKSLASH_OR_CONTROL = /[\\\u0000-\u001F\u007F-\u009F]/;

/** The string each level of indented output is indented with, in JSON and XML alike. */
export const INDENT = '  ';

/** How JSON is laid out: on one line, or indented with a line for each member, at a depth of nesting. */
export interface Layout {
  readonly indent: boolean;
  readonly depth: number;
}

/** Text as a JSON string, between quotes, with the quotes, backslashes, solidi and controls in it escaped. */
export function quotedJSON(text: string): string {
  return `"${text.replaceAll(NEEDS_ESCAPE, escapeCharacter)}"`;
}

/** Members joined into a JSON object or array, between its brackets, laid out as asked. */
export function joinedJSON(members: readonly string[], open: string, close: string, layout: Layout): string {
  if (!layout.indent || members.length === 0) return `${open}${members.join(',')}${close}`;
  const inner = `\n${INDENT.repeat(layout.depth + 1)}`;
  const separator = `,${inner}`;
  return `${open}${inner}${members.join(separator)}\n${INDENT.repeat(layout.depth)}${close}`;
}

/** A character as JSON writes it escaped: by its one-letter escape when it has one, else as `\uXXXX`, in capitals. */
export function escapeCharacter(character: string): string {
  const codePoint = character.codePointAt(0) as number;
  return SHORT_ESCAPES[character] ?? String.raw`\u${upperHex(codePoint, CODE_UNIT_HEX_DIGITS)}`;
}

/** Whether raw content that decoding looks at is written as an escape. */
function isEscape(written: string): boolean {
  return written.startsWith('\\');
}

/** The character that raw content decoding looks at stands for: an escape decoded, a surrogate pair as one character. */
function unescapeCharacter(written: string): string {
  return isEscape(written) ? (JSON.parse(`"${written}"`) as string) : written;
}

/** Whether XML can hold a character. */
function isAllowedInXML(character: string): boolean {
  return isChar(character.codePointAt(0) as number, false);
}

/** JSON text with each character XML cannot hold, lone surrogates included, replaced by its escape. */
export function escapeNonChars(json: string): string {
  if (!containsNonChar(json, false)) return json;
  return json.replaceAll(ESCAPE_OR_SPECIAL, (written) =>
    isEscape(written) || isAllowedInXML(written) ? written : escapeCharacter(written)
  );
}

/**
 * The decoder for `escape: true`: escapes are kept, written one way each: a backslash as `\\`,
 * the controls with one-letter escapes as those, and the other controls and any character XML
 * cannot hold as `\uXXXX`; every other character, escaped or not, as itself.
 */
export const escapingDecoder: StringDecoder = (raw) =>
  raw.replaceAll(ESCAPE_OR_SPECIAL, (written) => {
    const character = unescapeCharacter(written);
    return BACKSLASH_OR_CONTROL.test(character) || !isAllowedInXML(character) ? escapeCharacter(character) : character;
  });

/**
 * The decoder for `escape: false`: escapes are decoded, and a character XML cannot hold, escaped
 * or not, is replaced by what `fallback` gives for its escape, or by U+FFFD.
 */
export function decodeEscapes(fallback: (written: string) => string = () => '\uFFFD'): StringDecoder {
  return (raw) =>
    raw.replaceAll(ESCAPE_OR_SPECIAL, (written) => {
      const character = unescapeCharacter(written);
      if (isAllowedInXML(character)) return character;
      return fallback(isEscape(written) ? written : escapeCharacter(character));
    });
}
