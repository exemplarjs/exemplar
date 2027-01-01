import {
  type AsyncStreamReader,
  type AttributeDeclaration,
  type DtdItem,
  type EntityDeclaration,
  type ErrorHandler,
  type EventType,
  type Source,
  type SourceObject,
  type StreamReader as PublicStreamReader,
  type XMLError,
  XMLInputFactory,
} from '@exemplarjs/xml';
import type { StreamReaderDelegate } from '@exemplarjs/xml/filters';
import {
  CREATE_READER,
  cursorOf,
  reportEntity,
  DTD_ITEMS,
  ENCLOSING_BASE,
  type EnclosingBase,
  EXTERNAL_ENTITY,
  type ExternalEntity,
  INCLUDED_DECLARATIONS,
  IS_DECLARATION_INCLUDED,
  isReader,
  isUnfilteredCursor,
  PARSER_LINK,
  type ParserLink,
  ParserLocator,
  SET_ENTITY_LISTENER,
  SAXTreeHandler,
  READER_OPTIONS,
  ReaderInput,
  REPORTED_URI,
  type ResolvedOptions,
  resolveTargetURI,
  START_TAG_SERIAL,
  type SAXLocator,
  StreamReader,
  WITH_SYSTEM_ID,
} from '@exemplarjs/xml/internal';
import { EventCode } from '@exemplarjs/xml/internal/constants';
import { NoXmlnsURIAttributes, ReaderAttributes } from './attributes.ts';
import { XMLFilterImpl } from './filter.ts';
import type { Locator, SAXHandler } from './handler.ts';

/** SAX hears of entity boundaries through startEntity and endEntity, not as events. */
const READER_OVERRIDES = { reportEntityBoundaries: false } as const;

/** What a SAX parser adds to its factory's options, after SAX's own features. */
export interface SAXOptions {
  /** Make system ids in declarations absolute, as SAX's `resolve-dtd-uris` does; true by default. */
  readonly resolveDTDURIs?: boolean;
  /** Put `xmlns` attributes in the xmlns namespace rather than in none, as SAX's `xmlns-uris` does; false by default. */
  readonly xmlnsURIs?: boolean;
}

/**
 * A SAX parser: it reads a document and calls a handler's methods as it goes, as SAX's `XMLReader`
 * does. The handler is one object with whichever of SAX's handler methods it needs:
 *
 * ```ts
 * new SAXParser().parse('<a>hi</a>', {
 *   startElement: (uri, localName) => console.log('start', localName),
 *   characters: (text) => console.log('text', text),
 * });
 * ```
 *
 * It reads through a cursor made by `factory`, so the factory's options apply; `options` adds the
 * SAX features the factory doesn't have.
 *
 * It also reads a reader, which can be filtered or a delegate that changes what it reports, from
 * where the reader stands: at the start of a document, the whole document; at a start tag, that
 * element as a document of its own, leaving the reader at its end tag. The namespaces it inherits
 * are reported as prefix mappings, but not an `xml:base` of its ancestors, which SAX cannot say; only
 * exemplar's own tree builders learn of it. The reader's own options and error handler then apply.
 */
export class SAXParser {
  /** Makes the cursor each parse reads through. */
  readonly factory: XMLInputFactory;
  readonly options: SAXOptions;
  readonly #resolveDTDURIs: boolean;
  readonly #xmlnsURIs: boolean;

  constructor(factory: XMLInputFactory = new XMLInputFactory(), options: SAXOptions = {}) {
    this.factory = factory;
    this.options = options;
    this.#resolveDTDURIs = options.resolveDTDURIs ?? true;
    this.#xmlnsURIs = options.xmlnsURIs ?? false;
  }

  /** Parses a document, or reads a reader from where it stands, calling the handler's methods as it goes. */
  parse(source: Source | PublicStreamReader | StreamReaderDelegate, handler: SAXHandler): void {
    const state = new ParseState();
    // All in one method, as a handler may parse another document, and so on many levels deep.
    try {
      if (isReader(source)) {
        const input = new ReaderInput(source as StreamReader, { method: 'SAXParser.parse', mode: 'sync' });
        input.read(
          new InheritingDispatch(input, this.#readerDispatcher(source as StreamReader, handler, state), handler)
        );
      } else {
        const dispatcher = this.#sourceDispatcher(source, handler, false, state);
        let type = dispatcher.reader.eventType();
        while (!dispatcher.dispatch(type)) type = dispatcher.reader.next();
      }
    } finally {
      state.end();
    }
  }

  /** Parses a stream or any other source, or reads a reader, awaiting input as it arrives. */
  async parseAsync(
    source: Source | PublicStreamReader | AsyncStreamReader | StreamReaderDelegate,
    handler: SAXHandler
  ): Promise<void> {
    const state = new ParseState();
    try {
      if (isReader(source)) {
        const input = new ReaderInput(source as StreamReader, { method: 'SAXParser.parseAsync', mode: 'async' });
        const dispatcher = this.#readerDispatcher(source as StreamReader, handler, state);
        await input.readAsync(new InheritingDispatch(input, dispatcher, handler));
      } else {
        const dispatcher = this.#sourceDispatcher(source, handler, true, state);
        for (let type = dispatcher.reader.eventType(); ; type = dispatcher.reader.next()) {
          if (type === EventCode.NEED_INPUT) await dispatcher.reader.fill();
          else if (dispatcher.dispatch(type)) return;
        }
      }
    } finally {
      state.end();
    }
  }

  /** The dispatcher for a reader given to the parser, with the reader's options. */
  #readerDispatcher(reader: StreamReader, handler: SAXHandler, state: ParseState): ReaderDispatcher {
    return this.#dispatcher(reader, handler, cursorOf(reader)[READER_OPTIONS], undefined, state);
  }

  /** The dispatcher for a source, read by a cursor whose errors go to the handler, falling back on the factory's error handler. */
  #sourceDispatcher(source: Source, handler: SAXHandler, async: boolean, state: ParseState): ReaderDispatcher {
    const { factory } = this;
    const errorHandler = errorHandlerFor(handler, factory.options.errorHandler, state);
    const reader = factory[CREATE_READER](source, READER_OVERRIDES, async, errorHandler);
    return this.#dispatcher(reader, handler, factory.options, source, state);
  }

  /** The dispatcher for one parse, with the `Attributes` the namespace features call for. */
  #dispatcher(
    reader: StreamReader,
    handler: SAXHandler,
    options: ResolvedOptions,
    source: Source | undefined,
    state: ParseState
  ): ReaderDispatcher {
    state.listen(reader, handler);
    const { namespaceAware, namespacePrefixes } = options;
    // Reported namespace declarations carry no namespace URI unless xmlns-uris is on.
    const dropsXmlnsURIs = namespaceAware && namespacePrefixes && !this.#xmlnsURIs;
    const locator = new ReaderLocator(reader, source, state);
    const attributes = dropsXmlnsURIs
      ? new NoXmlnsURIAttributes(reader, true, locator)
      : new ReaderAttributes(reader, namespaceAware, locator);
    return new ReaderDispatcher(reader, handler, locator, attributes, namespaceAware, this.#resolveDTDURIs);
  }
}

/**
 * Dispatches what a reader given to the parser reads. An element read on its own has the prefix
 * mappings it inherits reported around it: started before its start tag, ended after its end tag.
 */
class InheritingDispatch {
  readonly #input: ReaderInput;
  readonly #dispatcher: ReaderDispatcher;
  readonly #handler: SAXHandler;

  constructor(input: ReaderInput, dispatcher: ReaderDispatcher, handler: SAXHandler) {
    this.#input = input;
    this.#dispatcher = dispatcher;
    this.#handler = handler;
  }

  /** Calls the handler for one event; returns true at the end of the input. */
  add(type: EventType): boolean {
    const handler = this.#handler;
    const { depth, inheritedNamespaces } = this.#input;
    if (type === EventCode.START_ELEMENT && depth === 1) {
      for (const [prefix, uri] of inheritedNamespaces) handler.startPrefixMapping?.(prefix, uri);
    }
    const ended = this.#dispatcher.dispatch(type);
    if (type === EventCode.END_ELEMENT && depth === 0)
      for (const prefix of inheritedNamespaces.keys()) handler.endPrefixMapping?.(prefix);
    return ended;
  }
}

/** What a parse's cursor and attributes lead to; it does not hold the handler, as either may be kept after the parse. */
class ParseState implements ParserLink {
  /** The parse's locator, until it ends. */
  locator: ParserLocator | undefined;
  /** The error being reported, which the locator gives the position of while the handler hears of it, as the JDK's does. */
  error: XMLError | undefined;
  /** The cursor that tells the handler of entities. */
  #observedCursor: StreamReader | undefined;

  /** Has the reader tell the handler where expanded entities start and end, if it wants to hear. */
  listen(reader: StreamReader, handler: SAXHandler): void {
    if (handler.startEntity === undefined && handler.endEntity === undefined) return;
    const cursor = cursorOf(reader);
    this.#observedCursor = cursor;
    cursor[SET_ENTITY_LISTENER]({
      startEntity: (name) => handler.startEntity?.(name),
      endEntity: (name) => handler.endEntity?.(name),
      // A filter or delegate sees each text whole, as it may go by it; a tree joins it again.
      splitsText: isUnfilteredCursor(reader, cursor) && hasCustomEntityMethods(handler),
    });
  }

  /** Ends the parse: its cursor tells the handler of no more entities, and attributes that are kept no longer lead to it. */
  end(): void {
    this.#observedCursor?.[SET_ENTITY_LISTENER](undefined);
    this.#observedCursor = undefined;
    this.locator = undefined;
  }
}

/** The handler at the end of a chain of filters. */
function lastHandler(handler: SAXHandler): SAXHandler {
  let last = handler;
  while (last instanceof XMLFilterImpl) last = last.handler;
  return last;
}

/** The method one kind of call goes to, past filters that only pass it on. */
function methodFor<Name extends keyof SAXHandler>(handler: SAXHandler, name: Name): SAXHandler[Name] {
  const passesOn = handler instanceof XMLFilterImpl && handler[name] === XMLFilterImpl.prototype[name];
  return passesOn ? methodFor(handler.handler, name) : handler[name];
}

/** Whether a handler does something of its own where entities start or end; a tree's only notes it. */
function hasCustomEntityMethods(handler: SAXHandler): boolean {
  return (['startEntity', 'endEntity'] as const).some((name) => {
    const method = methodFor(handler, name);
    return method !== undefined && method !== SAXTreeHandler.prototype[name];
  });
}

/** The handler's error methods, each falling back on the factory's, with the error noted while each runs. */
function errorHandlerFor(handler: SAXHandler, fallback: ErrorHandler, state: ParseState): ErrorHandler {
  const combined: { -readonly [K in keyof ErrorHandler]: ErrorHandler[K] } = {};
  for (const name of ['warning', 'error', 'fatalError'] as const) {
    const from = methodFor(handler, name) === undefined ? fallback : handler;
    if (from[name] === undefined) continue;
    combined[name] = (error: XMLError) => {
      state.error = error;
      try {
        from[name]?.(error);
      } finally {
        state.error = undefined;
      }
    };
  }
  return combined;
}

/** The cursor's location, read as SAX's `Locator2`; each getter asks the cursor, or the error being reported, when called. */
class ReaderLocator extends ParserLocator implements Locator {
  readonly #reader: StreamReader;
  /** The cursor the reader reads with, which says what entity an event is in. */
  readonly #cursor: StreamReader;
  readonly [PARSER_LINK]: ParseState;
  readonly #systemId: string | undefined;
  readonly #publicId: string | undefined;

  constructor(reader: StreamReader, source: Source | undefined, state: ParseState) {
    super();
    this.#reader = reader;
    this.#cursor = cursorOf(reader);
    this[PARSER_LINK] = state;
    state.locator = this;
    // Strings, bytes and chunks carry no identifiers; a source object may give either or both.
    const isSourceObject = typeof source === 'object' && !(source instanceof Uint8Array);
    const object = isSourceObject ? (source as SourceObject) : undefined;
    this.#systemId = object?.systemId;
    this.#publicId = object?.publicId;
  }

  get lineNumber(): number {
    return (this[PARSER_LINK].error ?? this.#reader.location()).line;
  }

  get columnNumber(): number {
    return (this[PARSER_LINK].error ?? this.#reader.location()).column;
  }

  get systemId(): string | undefined {
    return (this[PARSER_LINK].error ?? this.#reader.location()).systemId ?? this.#systemId;
  }

  get publicId(): string | undefined {
    return this.#publicId;
  }

  get xmlVersion(): string {
    return this.#reader.version() ?? '1.0';
  }

  get encoding(): string | undefined {
    return this.#reader.declaredEncoding() ?? this.#reader.encoding();
  }

  get [EXTERNAL_ENTITY](): ExternalEntity | null {
    return this.#cursor[EXTERNAL_ENTITY] ?? null;
  }

  get [ENCLOSING_BASE](): EnclosingBase {
    return this.#cursor[ENCLOSING_BASE];
  }

  /** A filter's locator asks this one in turn, and this one the reader, so each layer changes the URI as it does any other. */
  [REPORTED_URI](uri: string | undefined, locator: SAXLocator): string | undefined {
    if (locator === this && this.#reader === this.#cursor) return uri;
    return this.#cursor[WITH_SYSTEM_ID](uri, () => locator.systemId);
  }

  /** Included declarations are reported before the start tag that names them, the DTD's own at the DTD. */
  override get [IS_DECLARATION_INCLUDED](): boolean {
    return this.#reader.eventType() !== EventCode.DTD;
  }
}

/**
 * Turns one parse's cursor events into calls on the handler. SAX reports some things the cursor
 * doesn't, or reports them differently: prefix mappings around each element, the DTD's declarations
 * one by one, and CDATA as `characters` between `startCDATA` and `endCDATA`.
 */
class ReaderDispatcher {
  readonly reader: StreamReader;
  readonly #handler: SAXHandler;
  /** The `Attributes` passed to `startElement`, reading the cursor's current start tag. */
  readonly #attributes: ReaderAttributes;
  readonly #locator: ReaderLocator;
  readonly #namespaceAware: boolean;
  readonly #resolveDTDURIs: boolean;
  /**
   * The open elements' names, which their end tags report again: the namespace URI, local name and
   * qualified name of each, or with namespaces off, only the qualified name.
   */
  readonly #openElementNames: string[] = [];
  /** How many elements are open. */
  #depth = 0;
  /** The depth of the innermost open element that declares namespaces; 0 when none does. */
  #mappedDepth = 0;
  /** That depth for each declaring element further out, innermost last. */
  readonly #outerMappedDepths: number[] = [];
  /** Whether XInclude may add declarations as it includes content. */
  readonly #including: boolean;
  /** How many of those declarations the handler has heard of. */
  #includedReported = 0;

  constructor(
    reader: StreamReader,
    handler: SAXHandler,
    locator: ReaderLocator,
    attributes: ReaderAttributes,
    namespaceAware: boolean,
    resolveDTDURIs: boolean
  ) {
    this.reader = reader;
    this.#handler = handler;
    this.#locator = locator;
    this.#namespaceAware = namespaceAware;
    this.#resolveDTDURIs = resolveDTDURIs;
    this.#attributes = attributes;
    this.#including = cursorOf(reader)[INCLUDED_DECLARATIONS] !== StreamReader.prototype[INCLUDED_DECLARATIONS];
  }

  /** A system id from a declaration, made absolute against its base when `resolve-dtd-uris` is on. */
  #resolvedSystemId(systemId: string, baseURI: string | undefined): string {
    if (!this.#resolveDTDURIs) return systemId;
    return resolveTargetURI(systemId, baseURI);
  }

  /** Calls the handler for one event; returns true at the end of the document. */
  dispatch(type: EventType): boolean {
    const handler = this.#handler;
    const reader = this.reader;
    switch (type) {
      case EventCode.START_ELEMENT: {
        if (this.#including) this.#reportIncluded();
        this.#startElement();
        break;
      }
      case EventCode.END_ELEMENT: {
        this.#endElement();
        break;
      }
      case EventCode.CHARACTERS: {
        if (handler.characters !== undefined) handler.characters(reader.text());
        break;
      }
      case EventCode.CDATA: {
        handler.startCDATA?.();
        if (handler.characters !== undefined) handler.characters(reader.text());
        handler.endCDATA?.();
        break;
      }
      case EventCode.COMMENT: {
        if (handler.comment !== undefined) handler.comment(reader.text());
        break;
      }
      case EventCode.PROCESSING_INSTRUCTION: {
        handler.processingInstruction?.(reader.piTarget(), reader.piData());
        break;
      }
      case EventCode.ENTITY_REFERENCE: {
        handler.skippedEntity?.(reader.name());
        break;
      }
      case EventCode.SPACE: {
        // Inside the root, SPACE is whitespace in the element content the DTD declares.
        if (this.#depth > 0) handler.ignorableWhitespace?.(reader.text());
        break;
      }
      default: {
        return this.#dispatchDocumentEvent(type);
      }
    }
    return false;
  }

  /** Calls the handler for the events that come once: the start and end of the document, and the DTD; true at the end. */
  #dispatchDocumentEvent(type: EventType): boolean {
    const handler = this.#handler;
    if (type === EventCode.START_DOCUMENT) {
      handler.setDocumentLocator?.(this.#locator);
      SAXTreeHandler.setParserLocator(lastHandler(handler), this.#locator);
      handler.startDocument?.();
    } else if (type === EventCode.DTD) {
      const doctype = this.reader.doctype();
      handler.startDTD?.(doctype.name, doctype.publicId, doctype.systemId);
      for (const item of cursorOf(this.reader)[DTD_ITEMS]()) this.#dtdItem(item);
      handler.endDTD?.();
    } else if (type === EventCode.END_DOCUMENT) {
      handler.endDocument?.();
      return true;
    }
    return false;
  }

  /** Reports a start tag, after the prefix mappings it declares. */
  #startElement(): void {
    const handler = this.#handler;
    const reader = this.reader;
    this.#depth++;
    this.#attributes[START_TAG_SERIAL]++;
    const qName = reader.name();
    if (!this.#namespaceAware) {
      this.#openElementNames.push(qName);
      handler.startElement?.('', '', qName, this.#attributes);
      return;
    }
    if (handler.startPrefixMapping !== undefined || handler.endPrefixMapping !== undefined) {
      const declared = reader.namespaceCount();
      if (declared > 0) this.#startPrefixMappings(declared);
    }
    const uri = reader.namespaceURI();
    const localName = reader.localName();
    this.#openElementNames.push(uri, localName, qName);
    handler.startElement?.(uri, localName, qName, this.#attributes);
  }

  /** Reports an end tag, then the end of the prefix mappings its start tag declared. */
  #endElement(): void {
    const handler = this.#handler;
    const depth = this.#depth--;
    const open = this.#openElementNames;
    if (!this.#namespaceAware) {
      handler.endElement?.('', '', open.pop() as string);
      return;
    }
    const qName = open.pop() as string;
    const localName = open.pop() as string;
    handler.endElement?.(open.pop() as string, localName, qName);
    if (depth === this.#mappedDepth) this.#endPrefixMappings();
  }

  /** Reports the prefix mappings a start tag declares, and notes its depth for its end tag. */
  #startPrefixMappings(declared: number): void {
    const handler = this.#handler;
    const reader = this.reader;
    this.#outerMappedDepths.push(this.#mappedDepth);
    this.#mappedDepth = this.#depth;
    for (let i = 0; i < declared; i++) handler.startPrefixMapping?.(reader.namespacePrefix(i), reader.namespaceURI(i));
  }

  /** Reports the end of the prefix mappings the element now ending declared. */
  #endPrefixMappings(): void {
    const handler = this.#handler;
    const reader = this.reader;
    this.#mappedDepth = this.#outerMappedDepths.pop() as number;
    const declared = reader.namespaceCount();
    for (let i = 0; i < declared; i++) handler.endPrefixMapping?.(reader.namespacePrefix(i));
  }

  /** Reports the declarations XInclude has added since the last start tag, as it includes the content naming them. */
  #reportIncluded(): void {
    const items = cursorOf(this.reader)[INCLUDED_DECLARATIONS]();
    for (; this.#includedReported < items.length; this.#includedReported++) {
      this.#dtdItem(items[this.#includedReported] as DtdItem);
    }
  }

  /** Reports one thing the DTD held. */
  #dtdItem(item: DtdItem): void {
    const handler = this.#handler;
    switch (item.kind) {
      case 'entity': {
        this.#entityDeclaration(item.declaration);
        break;
      }
      case 'element': {
        handler.elementDecl?.(item.declaration.name, item.declaration.content);
        break;
      }
      case 'attribute': {
        const { element, name, value } = item.declaration;
        handler.attributeDecl?.(
          element,
          name,
          attributeType(item.declaration),
          DEFAULT_MODE_KEYWORDS[item.declaration.mode],
          value
        );
        break;
      }
      case 'notation': {
        const { name, publicId, systemId, baseURI } = item.declaration;
        handler.notationDecl?.(
          name,
          publicId,
          systemId === undefined ? undefined : this.#resolvedSystemId(systemId, baseURI)
        );
        break;
      }
      case 'pi': {
        handler.processingInstruction?.(item.target, item.data);
        break;
      }
      case 'comment': {
        handler.comment?.(item.text);
        break;
      }
      case 'startEntity': {
        handler.startEntity?.(item.name);
        break;
      }
      case 'skippedEntity': {
        handler.skippedEntity?.(item.name);
        break;
      }
      default: {
        handler.endEntity?.(item.name);
      }
    }
  }

  /** Reports an entity declaration: internal, external or unparsed; parameter entities are named `%name`. */
  #entityDeclaration(entity: EntityDeclaration): void {
    const name = entity.isParameterEntity ? `%${entity.name}` : entity.name;
    const systemId = entity.value === undefined ? this.#resolvedSystemId(entity.systemId ?? '', entity.baseURI) : '';
    reportEntity(this.#handler, name, entity, systemId);
  }
}

/** How SAX's `attributeDecl` writes each default mode; undefined for a plain default value. */
const DEFAULT_MODE_KEYWORDS: Readonly<Record<AttributeDeclaration['mode'], string | undefined>> = {
  REQUIRED: '#REQUIRED',
  IMPLIED: '#IMPLIED',
  FIXED: '#FIXED',
  DEFAULT: undefined,
};

/** An attribute type as SAX's `attributeDecl` writes it: enumerations as `(a|b)`, notations as `NOTATION (a|b)`. */
function attributeType(declaration: AttributeDeclaration): string {
  const values = `(${(declaration.values ?? []).join('|')})`;
  if (declaration.type === 'ENUMERATION') return values;
  return declaration.type === 'NOTATION' ? `NOTATION ${values}` : declaration.type;
}
