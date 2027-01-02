import { ErrorCode } from '@/errors/codes';
import type { Location } from '@/errors/xml-error';
import { scanError } from '@/tokenizer/scanner';
import type { Tokenizer } from '@/tokenizer/tokenizer';

/** The location of the document's first character. */
const DOCUMENT_START: Location = { line: 1, column: 1, offset: 0 };

/** How many external entities have been entered, in every document read. */
let enteredCount = 0;

/** One expansion of an external entity, which the nodes read from it share; two may have been read from one URI. */
export class ExternalEntity {
  /** The URI it was read from. */
  readonly uri: string;
  /** Its number among them, in the order they were entered. */
  readonly #serial = ++enteredCount;

  constructor(uri: string) {
    this.uri = uri;
  }

  /** Whether it was entered after another, as one inside that one is. */
  isAfter(other: ExternalEntity): boolean {
    return this.#serial > other.#serial;
  }
}

/** An entity being expanded in content. */
export interface EntityFrame {
  readonly entityName: string;
  /** The tokenizer of the text that referred to it, read again when it ends. */
  readonly parent: Tokenizer;
  /** How many elements were open where it began, as many as must be open where it ends. */
  readonly entityStartDepth: number;
  /** For an internal entity, where it was referred to, which its events report; worked out when asked. */
  readonly locate: (() => Location) | undefined;
  /** For an external entity with a known URI, what the nodes read from it share. */
  readonly externalEntity: ExternalEntity | undefined;
}

/**
 * The texts being read, as a stack: the document at the bottom, then each entity being expanded in
 * content, innermost last. The reader always reads the innermost text.
 *
 * Each text has a tokenizer of its own. Expanding `&chapter;` pushes a tokenizer for the entity's
 * text; when that text ends, the stack pops back to the text that referred to it, which carries on
 * after the reference. An entity must close every element it opens, so each frame remembers how
 * many elements were open where it began.
 *
 * Locations follow the innermost entity: inside an internal entity, events report where the entity
 * was referred to, and inside an external one, a place in its own file.
 */
export class EntityStack {
  /** The document entity's tokenizer, under every entity. */
  readonly document: Tokenizer;
  /** The tokenizer being read: the document's, or the innermost entity's. */
  current: Tokenizer;
  /** The document's system id. */
  readonly #systemId: string | undefined;
  readonly #frames: EntityFrame[] = [];
  /** How many entities are open. */
  depth = 0;
  /** How many elements were open where the innermost entity began; 0 in the document. */
  entityStartDepth = 0;
  /** The innermost open entity with a known URI of its own; undefined in the document's own text. */
  externalFrame: EntityFrame | undefined;
  /** Tokenizers of internal entities that have ended, kept to read the next one without allocating. */
  readonly tokenizerPool: Tokenizer[] = [];

  constructor(document: Tokenizer, systemId: string | undefined) {
    this.document = document;
    this.current = document;
    this.#systemId = systemId;
  }

  /** Whether the entity `name` is open, so that expanding it again would recurse. */
  isOpen(name: string): boolean {
    return this.depth > 0 && this.#frames.some((frame) => frame.entityName === name);
  }

  /** The names of the open entities, outermost first. */
  openEntityNames(): string[] {
    return this.#frames.map((frame) => frame.entityName);
  }

  /**
   * Starts reading entity `name` with `tokenizer`. It was referred to at buffer index `referenceIndex`
   * in the current text, with `openElements` elements open. An internal entity's text is replacement text.
   */
  enter(
    name: string,
    tokenizer: Tokenizer,
    referenceIndex: number,
    openElements: number,
    systemId: string | undefined
  ): void {
    const parent = this.current;
    const framesOutside = this.#frames.length;
    let location: Location | undefined;
    const locate = tokenizer.isReplacementText
      ? () => (location ??= this.locationIn(parent, referenceIndex, framesOutside))
      : undefined;
    const externalEntity = systemId === undefined ? undefined : new ExternalEntity(systemId);
    const frame = { entityName: name, parent, entityStartDepth: openElements, locate, externalEntity };
    this.#frames.push(frame);
    if (externalEntity !== undefined) this.externalFrame = frame;
    this.current = tokenizer;
    this.depth++;
    this.entityStartDepth = openElements;
  }

  /** Checks that the innermost entity, whose text has ended, has closed the elements it opened; returns it. */
  checkEntityEnd(openElements: number): EntityFrame {
    const frame = this.#frames.at(-1) as EntityFrame;
    if (openElements !== frame.entityStartDepth) {
      throw scanError(
        ErrorCode.WF_ENTITY_CONTENT,
        this.current.buffer.length,
        'An entity must end the elements it starts'
      );
    }
    return frame;
  }

  /** Closes the innermost entity and reads on around it. */
  leave(): void {
    if (this.current.isReplacementText) this.tokenizerPool.push(this.current);
    const frame = this.#frames.pop() as EntityFrame;
    this.current = frame.parent;
    if (frame === this.externalFrame)
      this.externalFrame = this.#frames.findLast(({ externalEntity }) => externalEntity !== undefined);
    this.depth--;
    this.entityStartDepth = this.#frames.at(-1)?.entityStartDepth ?? 0;
  }

  /** The location of buffer index `index` in `tokenizer`'s text, as seen inside the first `depth` open entities, by default all of them. */
  locationIn(tokenizer: Tokenizer, index: number, depth = this.#frames.length): Location {
    // The innermost entity decides: an internal one reports its reference, an external one its own text, id or none.
    const frame = depth > 0 ? (this.#frames[depth - 1] as EntityFrame) : undefined;
    if (frame?.locate !== undefined) return frame.locate();
    const systemId = frame === undefined ? this.#systemId : frame.externalEntity?.uri;
    const location = tokenizer.lines.locationAt(index);
    return systemId === undefined ? location : { ...location, systemId };
  }

  /** A location with the document's system id added, when it has none of its own. */
  withDocumentSystemId(location: Location): Location {
    const systemId = this.#systemId;
    if (systemId === undefined || location.systemId !== undefined) return location;
    return { ...location, systemId };
  }

  /** The location of the document's first character. */
  documentStart(): Location {
    return this.withDocumentSystemId(DOCUMENT_START);
  }

  /** The location of buffer index `index` in the document's own text. */
  documentLocation(index: number): Location {
    return this.locationIn(this.document, index, 0);
  }
}
