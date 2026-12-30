import { type Chunk, type ChunkSource, InvalidBytesError, PENDING } from '@/input/source';
import { TokenEndDetector } from './token-end.ts';
import type { Tokenizer } from './tokenizer.ts';

/**
 * Moves text from the source into the tokenizer's buffer.
 *
 * The source hands over the document's text a chunk at a time, and the tokenizer splits the
 * text in its buffer into tokens: a tag, a comment, a run of text. Often a token starts in the
 * buffer but doesn't end there. The buffer might hold `<!-- a long comm`, with the rest of the
 * comment still to come. The tokenizer then calls `fill` for more text, and scans the token
 * again from its start.
 *
 * `fill` decides how much text to add before that next scan:
 *
 * - Normally, at least as much as the token already has. Adding a little at a time would mean
 *   scanning a long token over and over; doubling it each time keeps the total work to about
 *   twice the token's length.
 * - Less, when the token may have ended in what has arrived and the source has nothing more for
 *   now. A `TokenEndDetector` tells, so that text that can't end the token costs no scan.
 */
export class ChunkReader {
  #source: ChunkSource;
  /** How many more characters the current fill adds before it stops; 0 when no fill is under way. */
  #charsToAppend = 0;
  /** Whether the current fill has added text, which the tokenizer has yet to scan. */
  #hasNewText = false;
  /** Tells whether the token being filled may have ended; made when the source first has nothing more for now. */
  #endDetector: TokenEndDetector | undefined;

  constructor(source: ChunkSource) {
    this.#source = source;
  }

  /** Starts reading another source from its beginning. */
  reset(source: ChunkSource): void {
    this.#source = source;
    this.#charsToAppend = 0;
    this.#endDetector = undefined;
  }

  /**
   * Adds enough text for the tokenizer to scan its unfinished token again.
   * Returns false if the source ran out for now; the next call carries on with the same fill.
   */
  fill(tokenizer: Tokenizer): boolean {
    if (this.#charsToAppend === 0) {
      this.#charsToAppend = Math.max(1, tokenizer.buffer.length - tokenizer.tokenStart);
      this.#hasNewText = false;
      // Appending moves the token to the buffer's start, so one further on is new.
      if (tokenizer.tokenStart > 0) this.#endDetector = undefined;
    }
    while (this.#charsToAppend > 0) {
      const chunk = this.#readDeferringFailure();
      if (chunk === null) break;
      if (chunk === PENDING) {
        // Without new text, another scan would find what the last one did, and ask for more for ever.
        if (!this.#hasNewText || !this.#tokenMayHaveEnded(tokenizer)) return false;
        break;
      }
      if (chunk === undefined) {
        tokenizer.final = true;
        break;
      }
      tokenizer.append(chunk, this.#source.isLatin1);
      // Looking at the chunks rather than the buffer keeps V8 from flattening the buffer on every append.
      this.#endDetector?.append(chunk);
      this.#charsToAppend -= chunk.length;
      this.#hasNewText ||= chunk.length > 0;
    }
    this.#charsToAppend = 0;
    return true;
  }

  /** Whether the token may have ended in the text that has arrived; if so, drops its detector, as a scan will tell. */
  #tokenMayHaveEnded(tokenizer: Tokenizer): boolean {
    this.#endDetector ??= new TokenEndDetector(tokenizer.buffer.slice(tokenizer.tokenStart));
    if (!this.#endDetector.mayHaveEnded()) return false;
    this.#endDetector = undefined;
    return true;
  }

  /**
   * Reads a chunk from the source. If its bytes can't be decoded after this fill has already
   * added text, returns null instead of throwing, so that text is tokenized first; the source
   * throws the same error on the next read.
   */
  #readDeferringFailure(): Chunk<string> | null {
    try {
      return this.#source.read();
    } catch (error) {
      if (!(error instanceof InvalidBytesError) || !this.#hasNewText) throw error;
      return null;
    }
  }
}
