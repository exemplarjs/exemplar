import { OwnLocatorFilter } from '@test/helpers/trees';
import { type Attributes, AttributesImpl, type Locator, type SAXHandler, XMLFilterImpl } from '@exemplarjs/sax';
import { createLocatorDelegate } from '@exemplarjs/test-support';

/** Copies the attributes of a start tag, which are valid only during its call. */
type CopyAttributes = (attributes: Attributes) => Attributes;

/** A copy made with `AttributesImpl`, as its documentation shows. */
export const copied: CopyAttributes = (attributes) => new AttributesImpl(attributes);

/** A list a filter fills itself, attribute by attribute. */
export const rebuilt: CopyAttributes = (attributes) => {
  const list = new AttributesImpl();
  for (let i = 0; i < attributes.length; i++)
    list.addAttribute(
      attributes.uri(i),
      attributes.localName(i),
      attributes.qName(i),
      attributes.type(i),
      attributes.value(i)
    );
  return list;
};

/** A handler that is no XMLFilterImpl and passes on every event, with the locator and attributes the functions give. */
export function passEvents(
  next: SAXHandler,
  locatorOf: (locator: Locator) => Locator,
  attributesOf: CopyAttributes = (attributes) => attributes
): SAXHandler {
  return {
    setDocumentLocator: (locator) => next.setDocumentLocator?.(locatorOf(locator)),
    startDocument: () => next.startDocument?.(),
    startDTD: (...doctype) => next.startDTD?.(...doctype),
    externalEntityDecl: (...declaration) => next.externalEntityDecl?.(...declaration),
    endDTD: () => next.endDTD?.(),
    startEntity: (name) => next.startEntity?.(name),
    endEntity: (name) => next.endEntity?.(name),
    startPrefixMapping: (...mapping) => next.startPrefixMapping?.(...mapping),
    startElement: (uri, localName, qName, attributes) =>
      next.startElement?.(uri, localName, qName, attributesOf(attributes)),
    characters: (text) => next.characters?.(text),
    ignorableWhitespace: (text) => next.ignorableWhitespace?.(text),
    processingInstruction: (...instruction) => next.processingInstruction?.(...instruction),
    endElement: (...tag) => next.endElement?.(...tag),
    endDocument: () => next.endDocument?.(),
  };
}

/** A filter that defers each start tag until the next event, not counting the start or end of an entity. */
class DeferStartTags extends XMLFilterImpl {
  readonly #copy: CopyAttributes;
  #deferred: Parameters<XMLFilterImpl['startElement']> | undefined;

  constructor(handler: SAXHandler, copy: CopyAttributes) {
    super(handler);
    this.#copy = copy;
  }

  protected release(): void {
    const deferred = this.#deferred;
    this.#deferred = undefined;
    if (deferred !== undefined) super.startElement(...deferred);
  }

  override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
    this.release();
    this.#deferred = [uri, localName, qName, this.#copy(attributes)];
  }

  override characters(text: string): void {
    this.release();
    super.characters(text);
  }

  override processingInstruction(target: string, data: string): void {
    this.release();
    super.processingInstruction(target, data);
  }

  override endElement(uri: string, localName: string, qName: string): void {
    this.release();
    super.endElement(uri, localName, qName);
  }
}

/** One that passes a deferred start tag on before an entity starts or ends, too. */
class DeferWithinEntity extends DeferStartTags {
  override startEntity(name: string): void {
    this.release();
    super.startEntity(name);
  }

  override endEntity(name: string): void {
    this.release();
    super.endEntity(name);
  }
}

/** A filter that passes each tag and text on only with the next one, but the start and end of an entity at once. */
export class OneEventBehind extends XMLFilterImpl {
  #deferred = (): void => undefined;

  #defer(event: () => void): void {
    this.#deferred();
    this.#deferred = event;
  }

  override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
    const copy = copied(attributes);
    this.#defer(() => super.startElement(uri, localName, qName, copy));
  }

  override characters(text: string): void {
    this.#defer(() => super.characters(text));
  }

  override endElement(uri: string, localName: string, qName: string): void {
    this.#defer(() => super.endElement(uri, localName, qName));
  }

  override endDocument(): void {
    this.#deferred();
    super.endDocument();
  }
}

/** Passes events on. */
type Wrap = (next: SAXHandler) => SAXHandler;

/** What puts a handler between the parser and the tree, by name. */
type NamedWrapper = readonly [string, Wrap];

/** A handler that is no XMLFilterImpl and gives a locator of its own, so that the tree never has the parser's. */
const withOwnLocator: Wrap = (next) => passEvents(next, (locator) => createLocatorDelegate(locator));

/** A locator that inherits from another, and asks it for everything. */
function inheritingLocator(locator: Locator): Locator {
  const keys = ['systemId', 'publicId', 'lineNumber', 'columnNumber', 'xmlVersion', 'encoding'] as const;
  return Object.create(locator, Object.fromEntries(keys.map((key) => [key, { get: () => locator[key] }]))) as Locator;
}

/** A proxy of a locator, which passes on everything asked of it. */
const proxyLocator = (locator: Locator): Locator =>
  new Proxy(locator, { get: (target, key) => target[key as keyof Locator] });

/** Wrappers that pass on the parser's locator, and the attributes, a copy, or others in the entity the tag is in. */
export const PARSER_LOCATOR_WRAPPERS: readonly NamedWrapper[] = [
  ['a handler that is no XMLFilterImpl', (next) => passEvents(next, (locator) => locator)],
  ['a filter that holds start tags back', (next) => new DeferStartTags(next, copied)],
  ['a filter that rebuilds attributes', (next) => new DeferWithinEntity(next, rebuilt)],
];

/** Wrappers after which the events still say what file each start tag was read from, whatever locator they give. */
export const FAITHFUL_WRAPPERS: readonly NamedWrapper[] = [
  ...PARSER_LOCATOR_WRAPPERS,
  ['a handler with a locator that inherits from the parser’s', (next) => passEvents(next, inheritingLocator)],
  ['a handler with a proxy of the parser’s locator', (next) => passEvents(next, proxyLocator)],
  ['a handler with a locator of its own', withOwnLocator],
  [
    'a filter that holds start tags back, before a handler with its own locator',
    (next) => new DeferStartTags(withOwnLocator(next), copied),
  ],
];

/** Wrappers after which a tree has only the start and end of entities, and the locator it is given, to go by. */
export const REBUILDING_WRAPPERS: readonly NamedWrapper[] = [
  [
    'a handler with its own locator and attributes',
    (next) => passEvents(next, (locator) => createLocatorDelegate(locator), rebuilt),
  ],
  [
    'a filter with its own locator and attributes',
    (next) => new OwnLocatorFilter(new DeferWithinEntity(next, rebuilt)),
  ],
  [
    'a filter that rebuilds attributes, before a handler with its own locator',
    (next) => new DeferWithinEntity(withOwnLocator(next), rebuilt),
  ],
];

/** A wrapper that passes a start tag on after the start of the entity following it, without saying where the tag was. */
export const LATE_REBUILDING_WRAPPER: NamedWrapper = [
  'a filter that holds start tags back and rebuilds attributes',
  (next) => new DeferStartTags(next, rebuilt),
];
