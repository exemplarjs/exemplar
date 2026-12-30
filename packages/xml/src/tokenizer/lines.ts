import type { Location } from '@/errors/xml-error';
import { lastIndexAtOrBefore } from '@/util/arrays';
import { Char } from '@/util/chars';
import { isLineEndPair, LINE_END_PAIR_LENGTH } from '@/util/normalize';
import * as Needle from './needles.ts';
import type { SearchCache } from './search.ts';
import type { Tokenizer } from './tokenizer.ts';

/**
 * Where the lines start in one segment of a document, so that an event object can find its
 * line and column long after the tokenizer has moved on.
 *
 * An event object only works out its location when something asks for it, and by then the
 * tokenizer may have dropped the event's text from its buffer. So, once event objects are in
 * use, the line counter records where each line starts as it passes it. A segment holds the
 * starts recorded between two drops of the buffer; each event keeps the segment it came from.
 *
 * Positions here are document offsets: counted from the start of the whole document, not of
 * the tokenizer's buffer.
 */
export class LineSegment {
  /** The line the segment begins on. */
  readonly firstLine: number;
  /** The document offset where that line starts, which may be before the segment begins. */
  readonly firstLineStart: number;
  /** The document offsets of the lines that start in the segment, in order. */
  readonly lineStarts: number[] = [];
  readonly systemId: string | undefined;
  /**
   * The line counter, while it is still recording this segment; undefined once it has finished.
   * An offset it hasn't counted up to yet is located by asking it.
   */
  counter: Pick<LineCounter, 'checkpointOffset' | 'locationOfOffset'> | undefined;

  constructor(
    firstLine: number,
    firstLineStart: number,
    systemId: string | undefined,
    counter: LineSegment['counter']
  ) {
    this.firstLine = firstLine;
    this.firstLineStart = firstLineStart;
    this.systemId = systemId;
    this.counter = counter;
  }

  /** The location of a document offset in this segment. */
  locate(offset: number): Location {
    let line: number;
    let column: number;
    const counter = this.counter;
    if (counter !== undefined && offset >= counter.checkpointOffset) {
      ({ line, column } = counter.locationOfOffset(offset));
    } else {
      const startIndex = lastIndexAtOrBefore(this.lineStarts, offset);
      line = this.firstLine + startIndex + 1;
      const lineStart = startIndex < 0 ? this.firstLineStart : (this.lineStarts[startIndex] as number);
      column = offset - lineStart + 1;
    }
    const systemId = this.systemId;
    return systemId === undefined ? { line, column, offset } : { line, column, offset, systemId };
  }
}

/** A document offset whose line is known, so that counting can go on from there. */
interface Checkpoint {
  readonly offset: number;
  readonly line: number;
  /** The document offset where the line starts. */
  readonly lineStart: number;
}

/** Where counting starts in every text. */
const TEXT_START: Checkpoint = { offset: 0, line: 1, lineStart: 0 };

/**
 * Works out line and column numbers for positions in a tokenizer's buffer.
 *
 * Counting from the start of the document every time would be slow, so the counter keeps two
 * checkpoints to count on from. The main one only moves forward, up to the start of the current
 * token, since nothing before that is asked about again. The other is at the last position
 * located inside the token, which can hold many errors: a later position is counted from there,
 * and an earlier one from the main checkpoint.
 *
 * It also records line starts into a `LineSegment` for event objects, once something asks for
 * them with `recordLineStarts`.
 *
 * Two kinds of position appear here. A buffer index counts from the start of the tokenizer's
 * buffer, which drops text as it goes; a document offset counts from the start of the whole
 * document. The offset is the tokenizer's `bufferOffset` plus the index. The counter keeps
 * offsets, which stay the same when the buffer drops text.
 */
export class LineCounter {
  readonly #tokenizer: Tokenizer;
  readonly #search: SearchCache;
  /** The main checkpoint, which only moves forward; line starts are recorded up to it. */
  #checkpoint = TEXT_START;
  /** The last position located in the current token, or the main checkpoint until there is one; never before it. */
  #lastLocated = TEXT_START;
  /** Where line starts are recorded for event objects, once something has asked for them. */
  #segment: LineSegment | undefined;

  constructor(tokenizer: Tokenizer, search: SearchCache) {
    this.#tokenizer = tokenizer;
    this.#search = search;
  }

  /** The document offset the lines have been counted up to. */
  get checkpointOffset(): number {
    return this.#checkpoint.offset;
  }

  /** Starts counting again from the beginning of a new text. */
  reset(): void {
    this.#checkpoint = this.#lastLocated = TEXT_START;
    this.#segment = undefined;
  }

  /** The location of a buffer index, which must be at or after the start of the current token. */
  locationAt(index: number): Location {
    return this.locationOfOffset(this.#tokenizer.bufferOffset + index);
  }

  /** The location of a document offset, which must be at or after the start of the current token. */
  locationOfOffset(offset: number): Location {
    const { buffer, bufferOffset, tokenStart } = this.#tokenizer;
    const bufferEnd = bufferOffset + buffer.length;
    const to = Math.min(offset, bufferEnd);
    this.#moveCheckpoint(Math.min(bufferOffset + tokenStart, to));
    let position = this.#checkpoint;
    // Asking for the token's start, which is the main checkpoint, must not forget the last position located.
    if (to > position.offset) {
      const from = this.#lastLocated.offset <= to ? this.#lastLocated : this.#checkpoint;
      position = this.#countLines(from, to);
      // A CR that ends the buffer may turn out to be half of a pair, so nothing is counted on from there.
      if (to < bufferEnd) this.#lastLocated = position;
    }
    return { line: position.line, column: offset - position.lineStart + 1, offset };
  }

  /** Starts recording line starts for event objects, if it hasn't already, and returns the segment it records into. */
  recordLineStarts(systemId: string | undefined): LineSegment {
    this.#segment ??= new LineSegment(this.#checkpoint.line, this.#checkpoint.lineStart, systemId, this);
    return this.#segment;
  }

  /** Records the line starts up to the end of the text, then lets the last segment go of this counter. */
  finish(): void {
    if (this.#segment === undefined) return;
    this.#moveCheckpoint(this.#tokenizer.bufferOffset + this.#tokenizer.buffer.length);
    this.#segment.counter = undefined;
  }

  /**
   * Counts up to a document offset, before the buffer drops the text in front of it, and starts a
   * new segment if line starts are being recorded.
   */
  drop(offset: number): void {
    this.#moveCheckpoint(offset);
    const segment = this.#segment;
    if (segment !== undefined) {
      segment.counter = undefined;
      this.#segment = new LineSegment(this.#checkpoint.line, this.#checkpoint.lineStart, segment.systemId, this);
    }
  }

  /** Moves the main checkpoint forward to document offset `to`, recording the line starts it passes if asked to. */
  #moveCheckpoint(to: number): void {
    if (to <= this.#checkpoint.offset) return;
    this.#checkpoint = this.#countLines(this.#checkpoint, to, this.#segment?.lineStarts);
    this.#lastLocated = this.#checkpoint;
  }

  /**
   * Counts the line ends from a checkpoint to document offset `to`: returns a checkpoint there, and adds
   * each line start it passes to `recordedStarts`, if given.
   */
  #countLines(from: Checkpoint, to: number, recordedStarts?: number[]): Checkpoint {
    let { line, lineStart } = from;
    for (let next = this.#nextLineStart(from.offset); next <= to; next = this.#nextLineStart(next)) {
      line++;
      lineStart = next;
      recordedStarts?.push(next);
    }
    return { offset: to, line, lineStart };
  }

  /** The document offset after the next line end at or after `offset`; past the buffer when there is none. */
  #nextLineStart(offset: number): number {
    const { buffer, bufferOffset, version11 } = this.#tokenizer;
    const index = offset - bufferOffset;
    const search = this.#search;
    const lineEnd = version11
      ? search.find(buffer, Needle.LINE_END_XML_11, index)
      : Math.min(search.find(buffer, Needle.CARRIAGE_RETURN, index), search.find(buffer, Needle.LINE_FEED, index));
    const isPair =
      lineEnd < buffer.length &&
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      buffer.charCodeAt(lineEnd) === Char.CARRIAGE_RETURN &&
      isLineEndPair(buffer, lineEnd + 1, version11);
    return bufferOffset + lineEnd + (isPair ? LINE_END_PAIR_LENGTH : 1);
  }
}
