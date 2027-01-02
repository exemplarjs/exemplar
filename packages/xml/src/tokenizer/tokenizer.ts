import { ErrorCode } from '@/errors/codes';
import type { ChunkSource } from '@/input/source';
import { grown } from '@/util/arrays';
import {
  ABOVE_LATIN_1,
  Char,
  codePointAt,
  codePointLabel,
  isChar,
  isHighSurrogate,
  isRestrictedChar,
  SURROGATE_PAIR_LENGTH,
  Unicode,
} from '@/util/chars';
import { CHARACTER_REFERENCE_OPEN_LENGTH, PREDEFINED_ENTITIES, readCharacterReference } from '@/util/references';
import { isWhitespaceChar } from '@/util/whitespace';
import { ChunkReader } from './chunk-reader.ts';
import {
  couldStartDeclaration,
  type Declaration,
  DECLARATION_START_LENGTH,
  DeclarationParser,
  startsWithDeclaration,
} from './declaration.ts';
import { DoctypeScanner } from './doctype.ts';
import { LineCounter } from './lines.ts';
import * as Needle from './needles.ts';
import * as ScanFlag from './scan-flags.ts';
import { MORE, sameSpan, scanError, scanName, type ScanState, skipSpacesTabsAndLineFeeds } from './scanner.ts';
import { NOT_SEARCHED, SearchCache } from './search.ts';
import {
  requireMore,
  CDATA_CLOSE_LENGTH,
  CDATA_OPEN_LENGTH,
  COMMENT_CLOSE_LENGTH,
  COMMENT_OPEN_LENGTH,
  END_TAG_OPEN_LENGTH,
  findCommentEnd,
  isWordPrefix,
  PI_CLOSE_LENGTH,
  PI_OPEN_LENGTH,
  scanRequiredName,
  skipWhitespace,
  handleMismatch,
  XML_DECLARATION_OPEN_LENGTH,
} from './syntax.ts';
import * as Token from './token.ts';

/** One of the token kinds. */
export type TokenKind = (typeof Token)[keyof typeof Token];

/** The markup that can start with `<!`. */
const COMMENT_CDATA_DOCTYPE_OPENERS = ['<!--', '<![CDATA[', '<!DOCTYPE'];

/**
 * A code unit `checkCharacter` must see in some version of XML: a control character but tab, LF and CR,
 * LS, a surrogate, U+FFFE or U+FFFF.
 */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const SPECIAL_CHARACTER = /[\0-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\uD800-\uDFFF\uFFFE\uFFFF]/g;
/** A run of character data without `<`, `&`, `]` or any SPECIAL_CHARACTER. */
const ORDINARY_TEXT_RUN =
  // oxlint-disable-next-line no-control-regex -- finding control characters is the point
  /[^<&\]\0-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F\u2028\uD800-\uDFFF\uFFFE\uFFFF]+/y;
/** A run of an attribute value without quotes, `<`, `&`, whitespace to normalize or any SPECIAL_CHARACTER. */
// oxlint-disable-next-line no-control-regex -- finding control characters is the point
const ORDINARY_VALUE_RUN = /[^"'<&\0-\u001F\u007F-\u009F\u2028\uD800-\uDFFF\uFFFE\uFFFF]+/y;
/** How far into a run of a value its characters are checked one by one; past this a regular expression is faster. */
const SHORT_VALUE_LENGTH = 24;
/** The name in an end tag as far as it is ASCII, which must repeat the start tag's and so needs no other check. */
const ASCII_END_TAG_NAME = /[^\t\n\r >\u0080-\uFFFF]+/y;

/** The attribute arrays before a start tag needs them; growing replaces it, so tokenizers can share it. */
const NO_ATTRIBUTES = new Int32Array(0);
/** How many attributes the arrays first grow to hold. */
const INITIAL_CAPACITY = 16;

/** Where a sticky pattern's match from `start` ends, or `start` if it doesn't match there. */
function matchEnd(pattern: RegExp, text: string, start: number): number {
  pattern.lastIndex = start;
  return pattern.test(text) ? pattern.lastIndex : start;
}

/** Settings the tokenizer needs. */
export interface TokenizerOptions {
  /** The longest name allowed, from `limits.nameLength`. */
  readonly maxNameLength: number;
  /** The text is an entity's replacement text: its line ends are not normalized again and its characters were checked. */
  readonly replacementText?: boolean;
  /** The text is an external entity, which may start with a text declaration rather than an XML declaration. */
  readonly externalEntity?: boolean;
  /** The document's version, for an entity of it; otherwise the XML declaration decides. */
  readonly version11?: boolean;
}

/**
 * Splits decoded text into tokens: start tags, end tags, runs of text, comments, PIs, CDATA
 * sections, the DOCTYPE, and references to entities.
 *
 * The tokenizer never builds strings. It records where each part of a token is in its buffer,
 * and the cursor slices out only what it needs. After `next()` returns a kind, these fields
 * describe the token:
 *
 * - START_TAG: `nameStart`/`nameEnd`, `selfClosing`, and `attributeCount` entries in the
 *   `attribute…` arrays, one per attribute.
 * - END_TAG: `nameStart`/`nameEnd`, and `endTagMatchesOpenElement`.
 * - TEXT, CDATA, COMMENT: `valueStart`/`valueEnd` and `valueFlags`.
 * - PI: the target in `nameStart`/`nameEnd`, the data in `valueStart`/`valueEnd`.
 * - DOCTYPE: the name in `nameStart`/`nameEnd`, the rest in `doctype`.
 * - ENTITY_REFERENCE: the entity's name in `nameStart`/`nameEnd`.
 *
 * Positions are buffer indexes. `buffer` holds the part of the document not yet consumed: text
 * before the current token is dropped as chunks arrive, and `bufferOffset` is the document
 * offset of the buffer's first character.
 *
 * When a token runs past the end of the buffer, the scans return MORE (see `syntax.ts`) and
 * `next()` fills the buffer and scans the token again. If an asynchronous source has nothing yet,
 * `next()` returns NEED_INPUT, and the next call carries on.
 *
 * Text and values are read in runs of ordinary characters, which native searches and regular
 * expressions step over; `checkCharacter` checks what a run stops at.
 */
export class Tokenizer implements ScanState {
  /** The part of the document not yet dropped. */
  buffer = '';
  /** The document offset of the buffer's first character. */
  bufferOffset = 0;
  /** Whether the source has no more text to give. */
  final = false;
  version11 = false;
  /** ScanFlag bits the current scan has set. */
  flags = 0;
  /** The index of the first colon in the last name scanned, or -1. */
  firstColon = -1;
  /** How many colons the last name scanned held. */
  colonCount = 0;

  /** Where the next token starts, as a buffer index. */
  nextTokenStart = 0;
  /** The kind of the token `next()` returned last, or 0 before the first. */
  kind: TokenKind | 0 = 0;
  /** Where the current token starts, as a buffer index. */
  tokenStart = 0;

  /** The current token's name: an element name, PI target, DOCTYPE name or entity name. */
  nameStart = 0;
  nameEnd = 0;
  /** The index of the first colon in that name, or -1, and how many colons it holds. */
  nameFirstColon = -1;
  nameColonCount = 0;
  /** The current token's content: text, CDATA, a comment or a PI's data. */
  valueStart = 0;
  valueEnd = 0;
  /** The ScanFlag bits found in that content, such as CR, which line-end normalization must handle. */
  valueFlags = 0;
  /** Whether the start tag ended with `/>`. */
  selfClosing = false;
  /** The document offset and length of the open element's name, when this tokenizer read its start tag; length -1 if not. */
  openElementNameOffset = 0;
  openElementNameLength = -1;
  /** Whether the last end tag repeated that name, so it needs no other comparison. */
  endTagMatchesOpenElement = false;

  /** How many attributes the start tag has. */
  attributeCount = 0;
  /** The ScanFlag bits of all the start tag's attributes, or-ed together. */
  allAttributeFlags = 0;
  /**
   * The start tag's attributes, one entry per attribute in parallel arrays: the name's span and its
   * colons, the value's span, and the ScanFlag bits found in the value.
   */
  attributeNameStart = NO_ATTRIBUTES;
  attributeNameEnd = NO_ATTRIBUTES;
  attributeFirstColon = NO_ATTRIBUTES;
  attributeColonCount = NO_ATTRIBUTES;
  attributeValueStart = NO_ATTRIBUTES;
  attributeValueEnd = NO_ATTRIBUTES;
  attributeFlags = NO_ATTRIBUTES;

  /** The XML or text declaration the text starts with, once `readDeclaration()` has read it. */
  declaration: Declaration | undefined;
  /** The DOCTYPE token's external identifier and internal subset. */
  readonly doctype = new DoctypeScanner();
  /** The lines of the text, counted when a location is asked for. */
  readonly lines: LineCounter;
  /** Whether the text is replacement text, whose line ends are not normalized again. */
  readonly isReplacementText: boolean;
  readonly maxNameLength: number;
  /** Called with a document offset before the text in front of it is dropped from the buffer. */
  onDrop: ((offset: number) => void) | undefined;

  readonly #options: TokenizerOptions;
  readonly #chunks: ChunkReader;
  /** Where the characters that end or flag a token next occur in the buffer. */
  readonly #search = new SearchCache();
  /** Whether `readDeclaration()` has read the declaration, or found there is none. */
  #declarationRead = false;
  /** Whether the last fill ran out of input before the token could be scanned again, so the next call fills first. */
  #needsInput = false;
  /** Whether character references follow XML 1.1's Char, which allows the C0 controls. */
  #isVersion11Document = false;
  /** Whether native searches find the end of text: in XML 1.0 while no character is above U+00FF. */
  #useNativeSearch = true;
  /** With native searches, the index `searchTextEnd` next leaves to the ordinary runs, or NOT_SEARCHED. */
  #nextSpecial = NOT_SEARCHED;

  constructor(source: ChunkSource, options: TokenizerOptions) {
    this.#options = options;
    this.#chunks = new ChunkReader(source);
    this.lines = new LineCounter(this, this.#search);
    this.maxNameLength = options.maxNameLength;
    this.isReplacementText = options.replacementText === true;
    if (options.version11 === true) this.useVersion11();
  }

  /** Switches to XML 1.1's rules; replacement text keeps its line ends, which were normalized before. */
  private useVersion11(): void {
    this.version11 = !this.isReplacementText;
    this.#useNativeSearch &&= this.isReplacementText;
    this.#isVersion11Document = true;
  }

  /** Starts over on new text, keeping the arrays already grown, to tokenize another entity's replacement text. */
  reset(source: ChunkSource): this {
    this.#chunks.reset(source);
    this.#needsInput = false;
    this.buffer = '';
    this.bufferOffset = 0;
    this.final = false;
    this.flags = 0;
    this.nextTokenStart = 0;
    this.kind = 0;
    this.tokenStart = 0;
    this.attributeCount = 0;
    this.allAttributeFlags = 0;
    this.openElementNameLength = -1;
    this.declaration = undefined;
    this.#declarationRead = false;
    this.#search.clear();
    this.lines.reset();
    this.#nextSpecial = NOT_SEARCHED;
    this.#useNativeSearch = true;
    return this;
  }

  /** Reads the XML declaration, if the document starts with one; returns false while input is pending. */
  readDeclaration(): boolean {
    if (this.#declarationRead) return true;
    // A fill under way goes on without a look at the buffer, which would flatten it for each chunk.
    while (this.#needsInput || (!this.final && this.declarationPending())) {
      if (!this.fill()) return false;
    }
    this.#declarationRead = true;
    const text = this.buffer;
    if (this.isReplacementText || !startsWithDeclaration(text)) return true;
    this.tokenStart = 0;
    const parser = new DeclarationParser(text);
    this.declaration = parser.parse(this.#options.externalEntity === true ? 'text' : 'xml');
    this.nextTokenStart = parser.end;
    if (this.declaration.version === '1.1' && this.#options.version11 === undefined) this.useVersion11();
    return true;
  }

  /** Whether the buffer may begin an XML declaration that has not all arrived. */
  private declarationPending(): boolean {
    const text = this.buffer;
    // Short replacement text is read to its end here, which spares its last token a rescan.
    if (text.length < DECLARATION_START_LENGTH) return this.isReplacementText || couldStartDeclaration(text);
    return startsWithDeclaration(text) && !text.includes('?>');
  }

  /** Reads the next token, pulling more text when a token runs past the buffer. */
  next(): TokenKind {
    if (this.#needsInput && !this.fill()) return this.reportNeedInput();
    for (;;) {
      this.tokenStart = this.nextTokenStart;
      this.flags = 0;
      const kind = this.scanToken();
      if (kind !== MORE) {
        this.kind = kind;
        return kind;
      }
      this.nextTokenStart = this.tokenStart;
      if (!this.fill()) return this.reportNeedInput();
    }
  }

  /** Reports that the source has nothing more yet. */
  private reportNeedInput(): TokenKind {
    this.kind = Token.NEED_INPUT;
    return Token.NEED_INPUT;
  }

  /** Fills the buffer to scan the current token again; false while the source has nothing yet. */
  private fill(): boolean {
    // The token is scanned again from its start, before where the last search began.
    this.#nextSpecial = NOT_SEARCHED;
    this.#needsInput = !this.#chunks.fill(this);
    return !this.#needsInput;
  }

  /**
   * Appends a chunk to the buffer, dropping the text before the current token first; an empty chunk changes nothing.
   * `isLatin1` says that the chunk is known to have no character above U+00FF.
   */
  append(chunk: string, isLatin1: boolean): void {
    if (chunk.length === 0) return;
    this.dropBeforeToken();
    this.buffer += chunk;
    this.#search.clear();
    if (this.#useNativeSearch && !isLatin1 && ABOVE_LATIN_1.test(chunk)) this.#useNativeSearch = false;
  }

  /** The current token's content as written: its line ends and references are left as they are. */
  rawValue(): string {
    const start = this.valueStart;
    // A single character comes from a table of strings, without a slice.
    return this.valueEnd - start === 1 ? this.buffer.charAt(start) : this.buffer.slice(start, this.valueEnd);
  }

  /** The current token's name as written: a tag's, a PI's target, a DOCTYPE's or an entity reference's. */
  rawName(): string {
    return this.buffer.slice(this.nameStart, this.nameEnd);
  }

  /** Records the name a scan has just read, from `start` to `end`, with the colons the scan counted in it. */
  recordName(start: number, end: number): void {
    this.nameStart = start;
    this.nameEnd = end;
    this.nameFirstColon = this.firstColon;
    this.nameColonCount = this.colonCount;
  }

  /** Drops the text before the current token, which no token needs again. */
  private dropBeforeToken(): void {
    const discarded = this.tokenStart;
    if (discarded === 0) return;
    const tokenOffset = this.bufferOffset + discarded;
    this.onDrop?.(tokenOffset);
    this.lines.drop(tokenOffset);
    this.buffer = this.buffer.slice(discarded);
    this.bufferOffset = tokenOffset;
    this.nextTokenStart -= discarded;
    this.tokenStart = 0;
  }

  /** Finds where character data from `start` stops, at `<`, `&` or the end of the input; MORE when more text may follow. */
  private findTextEnd(start: number): number {
    const text = this.buffer;
    let pos = this.#useNativeSearch ? this.searchTextEnd(start) : matchEnd(ORDINARY_TEXT_RUN, text, start);
    for (;;) {
      if (pos >= text.length) return this.final ? pos : MORE;
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      const char = text.charCodeAt(pos);
      if (char === Char.LESS_THAN || char === Char.AMPERSAND) return pos;
      if (text.startsWith(']]>', pos)) {
        throw scanError(ErrorCode.WF_CDATA_END_IN_TEXT, pos, ']]> is not allowed in character data');
      }
      pos = this.checkCharacter(pos);
      if (pos === MORE) return MORE;
      pos = matchEnd(ORDINARY_TEXT_RUN, text, pos);
    }
  }

  /** As ORDINARY_TEXT_RUN, by a native search for `<`, faster in Latin-1 text while nothing else needs handling. */
  private searchTextEnd(start: number): number {
    const text = this.buffer;
    const search = this.#search;
    if (this.#nextSpecial < start) {
      this.#nextSpecial = Math.min(
        search.find(text, Needle.AMPERSAND, start),
        search.find(text, Needle.CDATA_END, start),
        search.find(text, Needle.FORBIDDEN_LOW, start),
        search.find(text, Needle.FORBIDDEN_HIGH, start)
      );
    }
    return Math.min(search.find(text, Needle.LESS_THAN, start), this.#nextSpecial, text.length);
  }

  /** Finds where an attribute value from `start` stops, at its closing quote or `&`; MORE when it runs past the buffer. */
  private findValueEnd(start: number, quote: number): number {
    const text = this.buffer;
    let pos = start;
    for (;;) {
      pos = this.skipOrdinaryValue(pos, quote);
      if (pos >= text.length) return MORE;
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      const char = text.charCodeAt(pos);
      if (char === quote || char === Char.AMPERSAND) return pos;
      if (char === Char.LESS_THAN) {
        throw scanError(ErrorCode.WF_LT_IN_ATTRIBUTE, pos, '< is not allowed in an attribute value');
      }
      if (isWhitespaceChar(char, false)) {
        this.flags |= ScanFlag.WHITESPACE;
        pos++;
      } else {
        pos = this.checkCharacter(pos);
        if (pos === MORE) return MORE;
      }
    }
  }

  /** As ORDINARY_VALUE_RUN, but one by one for the first characters: most runs are short and ASCII. */
  private skipOrdinaryValue(start: number, quote: number): number {
    const text = this.buffer;
    const end = Math.min(start + SHORT_VALUE_LENGTH, text.length);
    for (let pos = start; pos < end; pos++) {
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      const char = text.charCodeAt(pos);
      if (char > Char.LESS_THAN && char < Char.DELETE) continue;
      if (char === quote) return pos;
      const isOrdinary = char >= Char.SPACE && char < Char.LESS_THAN && char !== Char.AMPERSAND;
      if (!isOrdinary) return matchEnd(ORDINARY_VALUE_RUN, text, pos);
    }
    return matchEnd(ORDINARY_VALUE_RUN, text, end);
  }

  /** Finds the `needle` that ends a comment, PI or CDATA section's content from `start`; MORE when it isn't buffered yet. */
  findDataEnd(start: number, needle: number): number {
    const end = this.#search.find(this.buffer, needle, start);
    if (end >= this.buffer.length) return MORE;
    this.checkCharacters(start, end);
    return end;
  }

  /** Checks the characters of `[start, end)`, and flags its line ends. */
  checkCharacters(start: number, end: number): void {
    this.flagCarriageReturn(start, end);
    const content = this.buffer.slice(start, end);
    SPECIAL_CHARACTER.lastIndex = 0;
    while (SPECIAL_CHARACTER.test(content))
      SPECIAL_CHARACTER.lastIndex = this.checkCharacter(start + SPECIAL_CHARACTER.lastIndex - 1) - start;
  }

  /** Flags a CR in `[start, end)`, which line-end normalization must handle; replacement text went through it before. */
  private flagCarriageReturn(start: number, end: number): void {
    const hasCarriageReturn = this.#search.find(this.buffer, Needle.CARRIAGE_RETURN, start) < end;
    if (hasCarriageReturn && !this.isReplacementText) this.flags |= ScanFlag.CR;
  }

  /**
   * Checks the character at `pos`, which an ordinary run may have stopped at, and flags a line end of XML 1.1.
   * Returns the index after it, or MORE for half of a surrogate pair split between chunks.
   */
  private checkCharacter(pos: number): number {
    // Replacement text was checked, and its line ends normalized, when its entity was declared.
    if (this.isReplacementText) return pos + 1;
    const codePoint = codePointAt(this.buffer, pos);
    if (this.version11 && (codePoint === Char.NEXT_LINE || codePoint === Char.LINE_SEPARATOR)) {
      this.flags |= ScanFlag.NEL_OR_LS;
    } else if (!isChar(codePoint, false) || (this.version11 && isRestrictedChar(codePoint))) {
      if (isHighSurrogate(codePoint) && pos === this.buffer.length - 1 && !this.final) return MORE;
      throw scanError(ErrorCode.WF_INVALID_CHARACTER, pos, `${codePointLabel(codePoint)} is not allowed here`);
    }
    return codePoint >= Unicode.SUPPLEMENTARY_FIRST ? pos + SURROGATE_PAIR_LENGTH : pos + 1;
  }

  /** Recognizes the token at `nextTokenStart` from its first character. */
  private scanToken(): TokenKind | typeof MORE {
    const start = this.nextTokenStart;
    if (start >= this.buffer.length) return this.final ? Token.END : MORE;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    return this.buffer.charCodeAt(start) === Char.LESS_THAN ? this.scanMarkup(start) : this.scanTextToken(start);
  }

  /** Scans character data, which runs over character and predefined references up to markup or another reference. */
  private scanTextToken(start: number): TokenKind | typeof MORE {
    // Indentation between tags is common, and needs no check.
    const blankEnd = skipSpacesTabsAndLineFeeds(this.buffer, start);
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const onlyBlankBeforeTag = blankEnd < this.buffer.length && this.buffer.charCodeAt(blankEnd) === Char.LESS_THAN;
    if (onlyBlankBeforeTag) return this.recordContent(Token.TEXT, start, blankEnd, blankEnd);
    return this.scanTextFrom(start, blankEnd);
  }

  /** Scans character data and its references on from `from`, in a text token that began at `start`. */
  private scanTextFrom(start: number, from: number): TokenKind | typeof MORE {
    let pos = from;
    for (;;) {
      pos = this.findTextEnd(pos);
      if (pos === MORE) return MORE;
      // A read past the end would make V8 call charCodeAt generically here from then on.
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      if (pos >= this.buffer.length || this.buffer.charCodeAt(pos) !== Char.AMPERSAND) break;
      const afterReference = this.scanReference(pos);
      if (afterReference === MORE) return MORE;
      if (afterReference < 0) {
        // An entity reference is a token of its own: end the text before it, or return it.
        if (pos > start) break;
        return this.recordEntityReference(pos, -afterReference);
      }
      this.flags |= ScanFlag.REFERENCE;
      pos = afterReference;
    }
    this.flagCarriageReturn(start, pos);
    return this.recordContent(Token.TEXT, start, pos, pos);
  }

  /** Records the entity reference from the `&` at `ampersand` to `afterSemicolon`. */
  private recordEntityReference(ampersand: number, afterSemicolon: number): TokenKind {
    this.recordName(ampersand + 1, afterSemicolon - 1);
    this.nextTokenStart = afterSemicolon;
    return Token.ENTITY_REFERENCE;
  }

  /**
   * Scans a reference at the `&` at `ampersand`. Returns the index after its `;`, negated when it
   * names an entity other than the predefined ones, or MORE. The sign carries that answer so
   * the hot text loop needs no second result.
   */
  private scanReference(ampersand: number): number {
    const text = this.buffer;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (text.charCodeAt(ampersand + 1) === Char.HASH) return this.scanCharacterReference(ampersand);
    const nameEnd = scanName(this, ampersand + 1);
    if (nameEnd === MORE) return MORE;
    if (nameEnd === ampersand + 1) throw scanError(ErrorCode.WF_REFERENCE, ampersand, 'Expected a name or # after &');
    if (nameEnd >= text.length) return requireMore(this, ampersand, 'Unterminated reference');
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const hasSemicolon = text.charCodeAt(nameEnd) === Char.SEMICOLON;
    if (!hasSemicolon) throw scanError(ErrorCode.WF_REFERENCE, nameEnd, 'Expected ; to end the reference');
    const namesEntity = this.colonCount !== 0 || !PREDEFINED_ENTITIES.has(text.slice(ampersand + 1, nameEnd));
    return namesEntity ? -(nameEnd + 1) : nameEnd + 1;
  }

  /** Scans `&#…;` or `&#x…;` at `ampersand`, checking that it names a Char; returns the index after it, or MORE. */
  private scanCharacterReference(ampersand: number): number {
    const text = this.buffer;
    const [digitsEnd, value] = readCharacterReference(text, ampersand + CHARACTER_REFERENCE_OPEN_LENGTH);
    if (digitsEnd >= text.length) return requireMore(this, ampersand, 'Unterminated reference');
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const malformed = value < 0 || text.charCodeAt(digitsEnd) !== Char.SEMICOLON;
    if (malformed) {
      throw scanError(ErrorCode.WF_CHARACTER_REFERENCE, ampersand, 'Malformed character reference');
    }
    if (!isChar(value, this.#isVersion11Document)) {
      throw scanError(ErrorCode.WF_CHARACTER_REFERENCE, ampersand, `&#${value}; does not refer to a legal character`);
    }
    return digitsEnd + 1;
  }

  /** Recognizes the markup that starts with the `<` at `lessThan`, from the character after it. */
  private scanMarkup(lessThan: number): TokenKind | typeof MORE {
    // eslint-disable-next-line prefer-code-point -- NaN past the end marks the end
    const afterLessThan = this.buffer.charCodeAt(lessThan + 1);
    if (Number.isNaN(afterLessThan)) return requireMore(this, lessThan, 'Unexpected end after <');
    if (afterLessThan === Char.SLASH) return this.scanEndTag(lessThan);
    if (afterLessThan === Char.QUESTION) return this.scanPi(lessThan);
    if (afterLessThan !== Char.EXCLAMATION) return this.scanStartTag(lessThan);
    return this.scanCommentCdataOrDoctype(lessThan);
  }

  /** Recognizes a comment, CDATA section or DOCTYPE from its `<!`. */
  private scanCommentCdataOrDoctype(lessThan: number): TokenKind | typeof MORE {
    const text = this.buffer;
    if (text.startsWith('<!--', lessThan)) return this.scanComment(lessThan);
    if (text.startsWith('<![CDATA[', lessThan)) return this.scanCdata(lessThan);
    if (text.startsWith('<!DOCTYPE', lessThan)) return this.scanDoctype(lessThan);
    if (isWordPrefix(this, lessThan, COMMENT_CDATA_DOCTYPE_OPENERS)) return MORE;
    throw scanError(ErrorCode.WF_MARKUP, lessThan, 'Unrecognized markup after <!');
  }

  /** Scans `<name attributes… >` or `<name… />`. */
  private scanStartTag(lessThan: number): TokenKind | typeof MORE {
    const nameEnd = scanRequiredName(this, lessThan + 1, ErrorCode.WF_NAME, 'an element name');
    if (nameEnd === MORE) return MORE;
    this.recordName(lessThan + 1, nameEnd);
    this.attributeCount = 0;
    this.allAttributeFlags = 0;
    // Most start tags have no attributes, and these touch none of the attribute state.
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const afterName = this.buffer.charCodeAt(nameEnd);
    if (afterName === Char.GREATER_THAN || afterName === Char.SLASH) return this.scanStartTagEnd(nameEnd, afterName);
    return this.scanAttributes(nameEnd);
  }

  /** Scans a start tag's attributes from `nameEnd`, just after the element name, to the tag's end. */
  private scanAttributes(nameEnd: number): TokenKind | typeof MORE {
    const text = this.buffer;
    let pos = nameEnd;
    for (;;) {
      const beforeSeparator = pos;
      pos = this.skipAttributeSeparator(pos);
      if (pos === MORE) return MORE;
      // eslint-disable-next-line prefer-code-point -- NaN past the end marks the end
      const char = text.charCodeAt(pos);
      if (char === Char.GREATER_THAN || char === Char.SLASH) return this.scanStartTagEnd(pos, char);
      if (Number.isNaN(char)) return requireMore(this, pos, 'Unexpected end in a start tag');
      if (pos === beforeSeparator)
        throw scanError(ErrorCode.WF_TAG, pos, 'Expected whitespace, > or /> in a start tag');
      pos = this.scanAttribute(pos);
      if (pos === MORE) return MORE;
    }
  }

  /** Skips the whitespace before an attribute or the tag's end; a single space, the most common, takes the quick path. */
  private skipAttributeSeparator(start: number): number {
    const text = this.buffer;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const second = text.charCodeAt(start + 1);
    const isSingleSpace = text.charCodeAt(start) === Char.SPACE && second > Char.SPACE && second < Char.NON_ASCII;
    return isSingleSpace ? start + 1 : skipWhitespace(this, start);
  }

  /** Scans the `>` or `/>` at `pos` that ends a start tag; `char` is the code unit there. */
  private scanStartTagEnd(pos: number, char: number): TokenKind | typeof MORE {
    this.selfClosing = char === Char.SLASH;
    const close = this.selfClosing ? pos + 1 : pos;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (this.buffer.charCodeAt(close) !== Char.GREATER_THAN) {
      if (close >= this.buffer.length) return requireMore(this, pos, 'Unexpected end in a start tag');
      throw scanError(ErrorCode.WF_TAG, pos, 'Expected > after /');
    }
    this.nextTokenStart = close + 1;
    return Token.START_TAG;
  }

  /** Scans `name = "value"` at `nameStart` and records it; returns the index after it, or MORE. */
  private scanAttribute(nameStart: number): number {
    const nameEnd = scanRequiredName(this, nameStart, ErrorCode.WF_TAG, 'an attribute name, > or />');
    if (nameEnd === MORE) return MORE;
    const colon = this.firstColon;
    const colonCount = this.colonCount;
    const text = this.buffer;
    // Most attributes have no whitespace around `=`.
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    let pos = text.charCodeAt(nameEnd) === Char.EQUALS ? nameEnd : skipWhitespace(this, nameEnd);
    if (pos === MORE) return MORE;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (text.charCodeAt(pos) !== Char.EQUALS) {
      return handleMismatch(this, pos, ErrorCode.WF_ATTRIBUTE, 'Expected = after the attribute name');
    }
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const afterEquals = text.charCodeAt(pos + 1);
    if (afterEquals === Char.DOUBLE_QUOTE || afterEquals === Char.APOSTROPHE) pos++;
    else pos = skipWhitespace(this, pos + 1);
    if (pos === MORE) return MORE;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    const quote = text.charCodeAt(pos);
    if (quote !== Char.DOUBLE_QUOTE && quote !== Char.APOSTROPHE) {
      return handleMismatch(this, pos, ErrorCode.WF_ATTRIBUTE, 'Expected a quoted attribute value');
    }
    const valueEnd = this.scanQuotedValue(pos + 1, quote);
    if (valueEnd === MORE) return MORE;
    this.recordAttribute(nameStart, nameEnd, colon, colonCount, pos + 1, valueEnd);
    return valueEnd + 1;
  }

  /** Scans an attribute value from `start`, just inside its quote, parsing its references; returns the closing quote's index, or MORE. */
  private scanQuotedValue(start: number, quote: number): number {
    this.flags = 0;
    let pos = start;
    for (;;) {
      pos = this.findValueEnd(pos, quote);
      if (pos === MORE) return requireMore(this, start, 'Unterminated attribute value');
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      if (this.buffer.charCodeAt(pos) === quote) return pos;
      const afterReference = this.scanReference(pos);
      if (afterReference === MORE) return MORE;
      this.flags |= afterReference < 0 ? ScanFlag.REFERENCE | ScanFlag.ENTITY : ScanFlag.REFERENCE;
      pos = Math.abs(afterReference);
    }
  }

  /** Doubles the capacity of every attribute array, or gives them their first. */
  private growAttributeArrays(): void {
    this.attributeNameStart = grown(this.attributeNameStart, INITIAL_CAPACITY);
    this.attributeNameEnd = grown(this.attributeNameEnd, INITIAL_CAPACITY);
    this.attributeFirstColon = grown(this.attributeFirstColon, INITIAL_CAPACITY);
    this.attributeColonCount = grown(this.attributeColonCount, INITIAL_CAPACITY);
    this.attributeValueStart = grown(this.attributeValueStart, INITIAL_CAPACITY);
    this.attributeValueEnd = grown(this.attributeValueEnd, INITIAL_CAPACITY);
    this.attributeFlags = grown(this.attributeFlags, INITIAL_CAPACITY);
  }

  /** Records one attribute's spans. */
  private recordAttribute(
    nameStart: number,
    nameEnd: number,
    colon: number,
    colonCount: number,
    valueStart: number,
    valueEnd: number
  ): void {
    const index = this.attributeCount;
    if (index === this.attributeNameStart.length) this.growAttributeArrays();
    this.attributeNameStart[index] = nameStart;
    this.attributeNameEnd[index] = nameEnd;
    this.attributeFirstColon[index] = colon;
    this.attributeColonCount[index] = colonCount;
    this.attributeValueStart[index] = valueStart;
    this.attributeValueEnd[index] = valueEnd;
    this.attributeFlags[index] = this.flags;
    this.allAttributeFlags |= this.flags;
    this.attributeCount = index + 1;
  }

  /**
   * Scans `</name S? >`. Most end tags simply repeat the open element's name, so that case is
   * checked first by comparing code units with the start tag, if it is still in the buffer.
   */
  private scanEndTag(lessThan: number): TokenKind | typeof MORE {
    const text = this.buffer;
    const openNameLength = this.openElementNameLength;
    const nameStart = lessThan + END_TAG_OPEN_LENGTH;
    const nameEnd = nameStart + openNameLength;
    const openNameStart = this.openElementNameOffset - this.bufferOffset;
    this.endTagMatchesOpenElement =
      openNameLength > 0 &&
      openNameStart >= 0 &&
      // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
      text.charCodeAt(nameEnd) === Char.GREATER_THAN &&
      sameSpan(text, openNameStart, nameStart, openNameLength);
    if (!this.endTagMatchesOpenElement) return this.scanEndTagFully(nameStart);
    this.nameStart = nameStart;
    this.nameEnd = nameEnd;
    this.nextTokenStart = nameEnd + 1;
    return Token.END_TAG;
  }

  /** Scans an end tag that doesn't simply repeat the open element's name, from its name. */
  private scanEndTagFully(nameStart: number): TokenKind | typeof MORE {
    const text = this.buffer;
    let nameEnd = matchEnd(ASCII_END_TAG_NAME, text, nameStart);
    // eslint-disable-next-line prefer-code-point -- scanName checks surrogate pairs
    if (text.charCodeAt(nameEnd) >= Char.NON_ASCII) nameEnd = scanName(this, nameStart);
    if (nameEnd === MORE) return MORE;
    if (nameEnd >= text.length) return requireMore(this, nameEnd, 'Unexpected end in an end tag');
    if (nameEnd === nameStart) throw scanError(ErrorCode.WF_NAME, nameEnd, 'Expected an element name');
    this.nameStart = nameStart;
    this.nameEnd = nameEnd;
    const close = skipWhitespace(this, nameEnd);
    if (close === MORE) return MORE;
    // eslint-disable-next-line prefer-code-point -- ASCII is never half a surrogate pair
    if (text.charCodeAt(close) !== Char.GREATER_THAN)
      return handleMismatch(this, close, ErrorCode.WF_TAG, 'Expected > to end the end tag');
    this.nextTokenStart = close + 1;
    return Token.END_TAG;
  }

  /** Scans `<?target data?>`; the target goes in the name fields and the data in the value fields. */
  private scanPi(lessThan: number): TokenKind | typeof MORE {
    const targetStart = lessThan + PI_OPEN_LENGTH;
    const targetEnd = scanRequiredName(this, targetStart, ErrorCode.WF_PI, 'a processing instruction target');
    if (targetEnd === MORE) return MORE;
    this.recordName(targetStart, targetEnd);
    // `xml` in any case is reserved, and `<?xml` itself is a declaration that isn't at the start.
    const target = targetEnd - lessThan === XML_DECLARATION_OPEN_LENGTH ? this.rawName() : '';
    if (target.toLowerCase() === 'xml') {
      const declaration = target === 'xml';
      throw scanError(
        declaration ? ErrorCode.WF_XML_DECLARATION_MISPLACED : ErrorCode.WF_PI_TARGET_XML,
        lessThan,
        declaration ? 'The XML declaration must come first' : 'Processing instruction targets matching xml are reserved'
      );
    }
    if (targetEnd + 1 >= this.buffer.length) {
      return requireMore(this, targetEnd, 'Unexpected end in a processing instruction');
    }
    let dataStart = targetEnd;
    if (!this.buffer.startsWith('?>', targetEnd)) {
      dataStart = skipWhitespace(this, targetEnd);
      if (dataStart === MORE) return MORE;
      if (dataStart === targetEnd) throw scanError(ErrorCode.WF_PI, targetEnd, 'Expected whitespace after the target');
    }
    const dataEnd = this.findDataEnd(dataStart, Needle.PI_END);
    if (dataEnd === MORE) return requireMore(this, dataStart, 'Unterminated processing instruction');
    return this.recordContent(Token.PI, dataStart, dataEnd, dataEnd + PI_CLOSE_LENGTH);
  }

  /** Scans `<!-- … -->`, where `--` may only end the comment. */
  private scanComment(lessThan: number): TokenKind | typeof MORE {
    const end = findCommentEnd(this, lessThan);
    if (end === MORE) return MORE;
    return this.recordContent(Token.COMMENT, lessThan + COMMENT_OPEN_LENGTH, end - COMMENT_CLOSE_LENGTH, end);
  }

  /** Scans `<![CDATA[ … ]]>`. */
  private scanCdata(lessThan: number): TokenKind | typeof MORE {
    const dataEnd = this.findDataEnd(lessThan + CDATA_OPEN_LENGTH, Needle.CDATA_END);
    if (dataEnd === MORE) return requireMore(this, lessThan, 'Unterminated CDATA section');
    return this.recordContent(Token.CDATA, lessThan + CDATA_OPEN_LENGTH, dataEnd, dataEnd + CDATA_CLOSE_LENGTH);
  }

  /** Records the content of text, a PI, a comment or a CDATA section, and where the next token starts. */
  private recordContent(kind: TokenKind, start: number, end: number, next: number): TokenKind {
    this.valueStart = start;
    this.valueEnd = end;
    this.valueFlags = this.flags;
    this.nextTokenStart = next;
    return kind;
  }

  /** Scans `<!DOCTYPE … >`, whose parts after the name the DOCTYPE token keeps. */
  private scanDoctype(lessThan: number): TokenKind | typeof MORE {
    const end = this.doctype.scan(this, lessThan);
    if (end === MORE) return MORE;
    this.nextTokenStart = end;
    return Token.DOCTYPE;
  }
}
