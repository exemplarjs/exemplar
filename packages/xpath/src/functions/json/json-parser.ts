import { releaseMatchedText, withoutByteOrderMark } from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import { ESCAPE_BODY } from './json-strings.ts';

/** One `"key": value` member of a JSON object, its key decoded. */
export interface JsonEntry {
  readonly key: string;
  readonly value: JsonValue;
}

/** A JSON value as the parser reads it: numbers and booleans keep the text they were written with, strings are decoded. */
export type JsonValue =
  | { readonly kind: 'object'; readonly entries: readonly JsonEntry[] }
  | { readonly kind: 'array'; readonly members: readonly JsonValue[] }
  | { readonly kind: 'string' | 'number' | 'boolean'; readonly text: string }
  | { readonly kind: 'null' };

/** Turns the text between a string's quotes, escapes and all, into the string the caller wants. */
export type StringDecoder = (raw: string) => string;

/** A JSON number (RFC 7159 §6), from the current position. */
const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
/** A run of characters a JSON string holds as they are: not quotes, backslashes or controls. */
const PLAIN_RUN = new RegExp(String.raw`[^"\\\u0000-\u001F]+`, 'y');
/** What follows a backslash in a valid escape. */
const ESCAPE = new RegExp(ESCAPE_BODY, 'y');
/** The deepest nesting of objects and arrays read; deeper JSON raises FOJS0001 rather than exhausting the stack. */
const MAX_DEPTH = 1000;

/** Whitespace between tokens: space, tab, line feed and carriage return. */
const WHITESPACE = /[ \t\n\r]+/y;

/**
 * Reads JSON text (RFC 7159) into a JsonValue: any value at the top, with whitespace around
 * tokens, after an optional byte order mark; FOJS0001 for anything else. Strings go through the
 * decoder, so that the caller's escape and fallback options decide what they hold.
 *
 * @example
 * parseJson('{"a": [1, "two"]}', (raw) => raw); // { kind: 'object', entries: [{ key: 'a', value: ... }] }
 */
export function parseJson(text: string, decode: StringDecoder): JsonValue {
  try {
    const parser = new JsonParser(withoutByteOrderMark(text), decode);
    const value = parser.value();
    parser.end();
    return value;
  } finally {
    // The parser's patterns match against the whole text, which the engine would keep for RegExp.input.
    releaseMatchedText();
  }
}

/** The state of one parse: the text, where it has got to, and the string decoder. */
class JsonParser {
  readonly #text: string;
  readonly #decode: StringDecoder;
  #position = 0;
  /** How many objects and arrays are open. */
  #depth = 0;

  constructor(text: string, decode: StringDecoder) {
    this.#text = text;
    this.#decode = decode;
  }

  /** Raises FOJS0001 for text that is not JSON, saying where. */
  #fail(message: string): never {
    return dynamicError(XPathErrorCode.INVALID_JSON, `${message} at offset ${this.#position} of the JSON text`);
  }

  /** Skips whitespace and returns the next character, or `''` at the end. */
  #peek(): string {
    WHITESPACE.lastIndex = this.#position;
    if (WHITESPACE.test(this.#text)) this.#position = WHITESPACE.lastIndex;
    return this.#text.charAt(this.#position);
  }

  /** Takes a character, which must come next. */
  #expect(character: string): void {
    if (this.#peek() !== character) this.#fail(`Expected "${character}"`);
    this.#position++;
  }

  /** Takes a keyword, which must come next, and returns it. */
  #keyword(word: string): string {
    if (!this.#text.startsWith(word, this.#position)) this.#fail(`Expected "${word}"`);
    this.#position += word.length;
    return word;
  }

  /** Reads one value. */
  value(): JsonValue {
    const next = this.#peek();
    switch (next) {
      case '{': {
        return { kind: 'object', entries: this.#list('}', () => this.#entry()) };
      }
      case '[': {
        return { kind: 'array', members: this.#list(']', () => this.value()) };
      }
      case '"': {
        return { kind: 'string', text: this.#string() };
      }
      case 't':
      case 'f': {
        return { kind: 'boolean', text: this.#keyword(next === 't' ? 'true' : 'false') };
      }
      case 'n': {
        this.#keyword('null');
        return { kind: 'null' };
      }
      default: {
        return { kind: 'number', text: this.#number() };
      }
    }
  }

  /** Checks that nothing but whitespace follows the value. */
  end(): void {
    if (this.#peek() !== '') this.#fail('Unexpected text after the JSON value');
  }

  /** Reads one `"key": value` member of an object. */
  #entry(): JsonEntry {
    if (this.#peek() !== '"') this.#fail('Expected a string key');
    const key = this.#string();
    this.#expect(':');
    return { key, value: this.value() };
  }

  /** Reads the items of an object or array from its opening bracket to its closing one, separated by commas. */
  #list<Item>(close: string, readItem: () => Item): Item[] {
    if (++this.#depth > MAX_DEPTH) this.#fail(`Objects and arrays nested more than ${MAX_DEPTH} deep`);
    this.#position++;
    const items: Item[] = [];
    if (this.#peek() !== close) {
      do items.push(readItem());
      while (this.#takeComma());
    }
    this.#expect(close);
    this.#depth--;
    return items;
  }

  /** Takes a comma when one comes next. */
  #takeComma(): boolean {
    if (this.#peek() !== ',') return false;
    this.#position++;
    return true;
  }

  /** Reads a string, quote to quote, and decodes it. */
  #string(): string {
    const start = this.#position + 1;
    const end = this.#stringEnd(start);
    this.#position = end;
    if (this.#text.charAt(end) !== '"') this.#fail('Expected a valid string character or escape');
    this.#position = end + 1;
    return this.#decode(this.#text.slice(start, end));
  }

  /** Where a string's content starting at `start` ends: past runs of plain characters and valid escapes, one escape at a time. */
  #stringEnd(start: number): number {
    const text = this.#text;
    let end = start;
    for (;;) {
      PLAIN_RUN.lastIndex = end;
      if (PLAIN_RUN.test(text)) end = PLAIN_RUN.lastIndex;
      if (text.charAt(end) !== '\\') return end;
      ESCAPE.lastIndex = end + 1;
      if (!ESCAPE.test(text)) return end;
      end = ESCAPE.lastIndex;
    }
  }

  /** Reads a number's text. */
  #number(): string {
    NUMBER.lastIndex = this.#position;
    const match = NUMBER.exec(this.#text);
    if (match === null) return this.#fail('Expected a JSON value');
    this.#position = NUMBER.lastIndex;
    return match[0];
  }
}
