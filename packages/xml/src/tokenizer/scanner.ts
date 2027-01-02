import { Char, codePointAt, isHighSurrogate, SURROGATE_PAIR_LENGTH, Unicode } from '@/util/chars';
import { ErrorFactory } from '@/util/errors';
import { NAME_CLASSES } from '@/util/names/name-chars';
import * as NameClass from '@/util/names/name-classes';
import { isNameChar, isNameStartChar } from '@/util/names/names';

/** What `scanName` reads and updates: the tokenizer, or a stand-in in tests. */
export interface ScanState {
  /** The text being scanned: the part of the document not yet dropped. */
  buffer: string;
  /** Whether no more text will be appended. */
  final: boolean;
  /** The index of the first colon in the last name scanned, or -1. */
  firstColon: number;
  /** How many colons the last name held. */
  colonCount: number;
}

/** Returned when a scan reaches the end of the buffer before it can tell where its token ends. */
export const MORE = -1;

/** A well-formedness error a scan found, at a buffer index; the reader turns it into an XMLError with a location. */
export class ScanError extends Error {
  readonly code: string;
  /** Where in the buffer the error is. */
  readonly index: number;

  constructor(code: string, index: number, message: string) {
    super(message);
    this.name = 'ScanError';
    this.code = code;
    this.index = index;
  }
}

/** A ScanError built by ErrorFactory: a small call keeps the tokenizer's hot functions within V8's inlining budget. */
export function scanError(code: string, index: number, message: string): ScanError {
  return ErrorFactory.create(ScanError, code, index, message);
}

/** Strings longer than this are compared with one slice rather than a character at a time. */
const SLICE_COMPARE_LENGTH = 16;

/** Whether `text` holds `expected` at `start`; faster than `startsWith` with a position. */
export function matchesAt(text: string, start: number, expected: string): boolean {
  const length = expected.length;
  if (length > SLICE_COMPARE_LENGTH) {
    // The last character rejects most mismatches before a slice.
    // eslint-disable-next-line prefer-code-point -- compares code units
    const lastCharEqual = text.charCodeAt(start + length - 1) === expected.charCodeAt(length - 1);
    return lastCharEqual && text.slice(start, start + length) === expected;
  }
  for (let i = 0; i < length; i++) {
    // eslint-disable-next-line prefer-code-point -- compares code units
    if (text.charCodeAt(start + i) !== expected.charCodeAt(i)) return false;
  }
  return true;
}

/** Whether two spans of the same text, starting at `firstStart` and `secondStart`, hold the same characters. */
export function sameSpan(text: string, firstStart: number, secondStart: number, length: number): boolean {
  for (let i = 0; i < length; i++) {
    // eslint-disable-next-line prefer-code-point -- compares code units
    if (text.charCodeAt(firstStart + i) !== text.charCodeAt(secondStart + i)) return false;
  }
  return true;
}

/** Skips spaces, tabs and LFs, which need no check in character data; returns the index after them. */
export function skipSpacesTabsAndLineFeeds(text: string, start: number): number {
  const end = text.length;
  let pos = start;
  while (pos < end) {
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const char = text.charCodeAt(pos);
    if (char !== Char.SPACE && char !== Char.LINE_FEED && char !== Char.TAB) return pos;
    pos++;
  }
  return pos;
}

/**
 * The index after the character above U+007F at `pos` in a name, `pos` if it can't be there, or MORE.
 * `first` asks whether it may start the name.
 */
function skipNonAsciiNameChar(state: ScanState, pos: number, first: boolean): number {
  const { buffer, final } = state;
  const codePoint = codePointAt(buffer, pos);
  if (isHighSurrogate(codePoint) && pos === buffer.length - 1 && !final) return MORE;
  const isAllowed = first ? isNameStartChar(codePoint) : isNameChar(codePoint);
  if (!isAllowed) return pos;
  return codePoint >= Unicode.SUPPLEMENTARY_FIRST ? pos + SURROGATE_PAIR_LENGTH : pos + 1;
}

/** Records a colon in a name. */
function recordColon(state: ScanState, pos: number): void {
  if (state.colonCount === 0) state.firstColon = pos;
  state.colonCount++;
}

/** Whether a code unit is an ASCII letter; an upper-case one differs from its lower case only in the bit a space has. */
function isAsciiLetter(char: number): boolean {
  const lowerCase = char | Char.SPACE;
  return lowerCase >= Char.LOWER_A && lowerCase <= Char.LOWER_Z;
}

/**
 * Scans a name from `start`, recording its colons in `firstColon` and `colonCount`. Returns the
 * index after it, `start` when no name starts there, or MORE.
 */
export function scanName(state: ScanState, start: number): number {
  const text = state.buffer;
  state.firstColon = -1;
  state.colonCount = 0;
  let pos = start;
  while (pos < text.length) {
    // eslint-disable-next-line prefer-code-point -- steps by code unit; skipNonAsciiNameChar checks surrogate pairs
    const char = text.charCodeAt(pos);
    if (isAsciiLetter(char)) {
      pos++;
      continue;
    }
    if (char >= Char.NON_ASCII) {
      const next = skipNonAsciiNameChar(state, pos, pos === start);
      if (next <= pos) return next;
      pos = next;
      continue;
    }
    const nameClass = NAME_CLASSES[char] as number;
    if (nameClass < NameClass.NAME_START_CHAR && (nameClass === NameClass.NONE || pos === start)) return pos;
    if (nameClass === NameClass.COLON) recordColon(state, pos);
    pos++;
  }
  return state.final ? pos : MORE;
}
