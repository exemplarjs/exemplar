import {
  ENCLOSING_BASE,
  type EnclosingBase,
  EXTERNAL_ENTITY,
  INSTRUCTION_ENTITY,
  PARSER_LINK,
  REPORTED_URI,
  START_TAG_SERIAL,
} from '@/cursor/internal';
import type { ExternalEntity } from '@/entities/entity-stack';
import { type ParserLink, ParserLocator, type SAXAttributes, type SAXLocator } from './structure-check.ts';

/** An external entity told to have started and not ended, or the document itself. */
interface OpenEntity {
  /** How many elements were open at its start, and one for the document. */
  readonly depth: number;
  /** What the parser was in then, as `EXTERNAL_ENTITY` has it. */
  readonly entity: ExternalEntity | null | undefined;
  /** That entity, if the parser had just entered it; undefined where only the locator given is known to be in this one. */
  entered: ExternalEntity | undefined;
  /** That of what is told to be open around it. */
  readonly outerURI: string | undefined;
  /** The URI the locator given had then; undefined if it may not have been in the entity yet. */
  uri: string | undefined;
}

/** What is told to be open at a document's start. */
const createDocumentEntity = (entity: ExternalEntity | null | undefined, uri: string | undefined): OpenEntity => ({
  depth: 0,
  entity,
  entered: undefined,
  outerURI: undefined,
  uri,
});

/**
 * The base URIs a tree built from SAX events takes from the external entities its nodes were read from.
 *
 * A start tag's attributes say which entity it is in, unless a filter made them itself. A node is at the
 * top of an entity where that is another than its parent's. If one of the two cannot say, it is at the
 * top where an external entity was told to start in its parent: that one, or the one the parser went back to.
 */
export class SAXEntityScope {
  /** The locator the handler was given, whose URIs the tree takes. */
  locator: SAXLocator | undefined;
  /** The parser whose own locator the handler was given, by itself or beside a filter's. */
  #locatorParser: ParserLink | undefined;
  /** The parser the events come from: the one given, or the one that start tags' attributes lead to. */
  #parser: ParserLink | undefined;
  /** The parser that said what the open elements are in. */
  #lastParser: ParserLink | undefined;
  /** What the document and each open element is in, as `EXTERNAL_ENTITY` has it. */
  #elementEntities: (ExternalEntity | null | undefined)[] = [];
  /** For the document and each entity told to be open, the innermost external one there. */
  #openEntities: OpenEntity[] = [createDocumentEntity(undefined, undefined)];
  /** The names of the external entities the document declares. */
  readonly #externalNames = new Set<string>();
  /** The number of the last start tag whose attributes were given. */
  #startTagSerial = 0;

  /** Notes the locator a handler is given, which is the parser's own unless a filter gives another. */
  setDocumentLocator(locator: SAXLocator): void {
    this.locator = locator;
    this.setParserLocator(locator);
  }

  /** Notes the parser's own locator, set after the one given where a filter gives another. */
  setParserLocator(locator: SAXLocator): void {
    this.#locatorParser = ParserLocator.isParserLocator(locator) ? locator[PARSER_LINK] : undefined;
    this.#setParser(this.#locatorParser);
  }

  /** The parser's own locator, until its parse ends; undefined where it is not known. */
  get parserLocator(): ParserLocator | undefined {
    return this.#parser?.locator;
  }

  /** Starts a document; returns the base URI around it, its own URI unless the parser's locator says more. */
  startDocument(): EnclosingBase {
    this.#lastParser = undefined;
    this.#setParser(this.#locatorParser);
    const { parserLocator } = this;
    const entity = parserLocator?.[EXTERNAL_ENTITY] ?? null;
    this.#elementEntities = [entity];
    this.#openEntities = [createDocumentEntity(entity, this.locator?.systemId)];
    this.#externalNames.clear();
    this.#startTagSerial = 0;
    const base = parserLocator?.[ENCLOSING_BASE];
    if (base === undefined) return { startURI: this.locator?.systemId, references: [] };
    return { ...base, startURI: this.#reportedURI(base.startURI) };
  }

  /** Notes an external entity the DTD declares. */
  declareExternal(name: string): void {
    this.#externalNames.add(name);
  }

  /** Notes an entity told to start in the innermost open element. */
  startEntity(name: string): void {
    const { locator, parserLocator } = this;
    const entity = parserLocator?.[EXTERNAL_ENTITY];
    const enclosing = this.#innermostExternal;
    const isKnown = entity !== undefined && enclosing.entity !== undefined;
    const isEntered = isKnown && entity !== null && (enclosing.entity === null || entity.isAfter(enclosing.entity));
    // The parser says nothing of an entity a filter tells of itself, which only the filter's locator is in.
    const isDeclared = (!isKnown || locator !== parserLocator) && this.#externalNames.has(name);
    if (!isEntered && !isDeclared) {
      this.#openEntities.push(enclosing);
      return;
    }
    const uri = locator?.systemId;
    // Until the locator has been seen in an entity at its start, it may come to be in one only later.
    const isLate = enclosing.uri === undefined || (enclosing.depth === 0 && uri === enclosing.uri);
    this.#openEntities.push({
      depth: this.#elementEntities.length,
      entity,
      entered: isEntered ? entity : undefined,
      outerURI: enclosing.uri,
      uri: isLate ? undefined : uri,
    });
  }

  /** The innermost external entity told to be open, or the document. */
  get #innermostExternal(): OpenEntity {
    return this.#openEntities.at(-1) as OpenEntity;
  }

  /** Notes the end of the innermost entity told to be open. */
  endEntity(): void {
    if (this.#openEntities.length > 1) this.#openEntities.pop();
  }

  /** Enters an element; returns the base URI it has as a node at the top of an external entity, undefined elsewhere. */
  enter(attributes: SAXAttributes): string | undefined {
    const entity = this.#entityOf(attributes);
    const base = this.#entityBaseIn(entity);
    this.#elementEntities.push(entity);
    return base;
  }

  /** Leaves the innermost open element. */
  leave(): void {
    this.#elementEntities.pop();
  }

  /** The base URI a processing instruction has, as `enter` returns an element's. */
  instructionBase(): string | undefined {
    const { parserLocator } = this;
    // A filter may have added it outside the entity the parser has reached, which is then not told to be open.
    const reached = parserLocator?.[EXTERNAL_ENTITY];
    const { entered } = this.#innermostExternal;
    return this.#entityBaseIn(parserLocator?.[INSTRUCTION_ENTITY] ?? (entered === reached ? reached : undefined));
  }

  /** Changes the parser; what one says of the open elements cannot be compared with what another says. */
  #setParser(parser: ParserLink | undefined): void {
    this.#parser = parser;
    const previous = this.#lastParser;
    if (parser === undefined || parser === previous) return;
    this.#lastParser = parser;
    if (previous === undefined) return;
    this.#elementEntities.fill(undefined);
    for (const openEntity of this.#openEntities) openEntity.entered = openEntity.uri = undefined;
    this.#startTagSerial = 0;
  }

  /** What a start tag's attributes say of the entity it is in, unless they are copies of an earlier tag's or another document's. */
  #entityOf(attributes: SAXAttributes): ExternalEntity | null | undefined {
    const serial = attributes[START_TAG_SERIAL] ?? 0;
    const parser = attributes[PARSER_LINK];
    if (this.parserLocator === undefined && parser?.locator !== undefined) this.#setParser(parser);
    if (serial <= this.#startTagSerial || parser !== this.#parser) return undefined;
    this.#startTagSerial = serial;
    return attributes[EXTERNAL_ENTITY];
  }

  /** The base URI of a node in an entity, if it is at its top. */
  #entityBaseIn(entity: ExternalEntity | null | undefined): string | undefined {
    const parentEntity = this.#elementEntities.at(-1);
    if (entity !== undefined && parentEntity !== undefined)
      return entity === parentEntity || entity === null ? undefined : this.#reportedURI(entity.uri);
    const { depth, entered, outerURI, uri } = this.#innermostExternal;
    if (depth !== this.#elementEntities.length) return undefined;
    if (entered === undefined) {
      const entityURI = uri ?? this.locator?.systemId;
      return entityURI === outerURI ? undefined : entityURI;
    }
    const reached = this.parserLocator?.[EXTERNAL_ENTITY];
    if (reached === null) return undefined;
    // The parser may have read on into an entity inside the one told, whose start is still to be told.
    const isAhead = reached === undefined || reached.isAfter(entered);
    return this.#reportedURI((isAhead ? entered : reached).uri);
  }

  /** The URI the locator given has for a file, which a filter may change; where the locator is now, if it is not the parser's. */
  #reportedURI(uri: string | undefined): string | undefined {
    const { locator, parserLocator } = this;
    return parserLocator === undefined || locator === undefined
      ? locator?.systemId
      : parserLocator[REPORTED_URI](uri, locator);
  }
}
