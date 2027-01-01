import { type Document, DocumentBuilder } from '@exemplarjs/dom';
import { type SAXHandler, type SAXOptions, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter } from '@exemplarjs/test-support';
import { Axis, NodeKind, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import type {
  AsyncEventReader,
  AsyncStreamReader,
  EventReader,
  SourceObject,
  StreamReader,
  XMLInputFactory,
} from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';

/** A tree of either kind. */
type Tree = Document | XdmNode;

/** What builds trees of one kind. */
interface TreeBuilder<Built extends Tree> {
  parse(source: SourceObject | StreamReader | StreamReaderDelegate): Built;
  parseAsync(source: SourceObject | AsyncStreamReader): Promise<Built>;
  build(events: EventReader): Built;
  buildAsync(events: AsyncEventReader): Promise<Built>;
  createSAXHandler(): SAXHandler & { readonly document: Built };
}

/** Builds a tree of a source read through a factory. */
type Route<Built extends Tree> = (factory: XMLInputFactory, source: SourceObject) => Built | Promise<Built>;

/** A filter that passes on a locator of its own. */
export const OwnLocatorFilter = createOwnLocatorFilter(XMLFilterImpl);

/** Builds a tree from the SAX events of a source or a reader, sent through the handler `wrap` puts before the tree's. */
export function buildFromSAX<Built extends Tree>(
  factory: XMLInputFactory,
  handler: SAXHandler & { readonly document: Built },
  source: Parameters<SAXParser['parse']>[0],
  wrap: (handler: SAXHandler) => SAXHandler = (next) => next,
  options: SAXOptions = {}
): Built {
  new SAXParser(factory, options).parse(source, wrap(handler));
  return handler.document;
}

/** The routes to a tree of one kind that read the document themselves. */
function cursorRoutes<Built extends Tree>(
  builderFor: (factory: XMLInputFactory) => TreeBuilder<Built>
): readonly (readonly [string, Route<Built>])[] {
  return [
    ['the source', (factory, source) => builderFor(factory).parse(source)],
    ['the source, asynchronously', (factory, source) => builderFor(factory).parseAsync(source)],
    ['a reader', (factory, source) => builderFor(factory).parse(factory.createStreamReader(source))],
  ];
}

/** The routes to a tree of one kind that are given SAX events. */
function saxRoutes<Built extends Tree>(
  builderFor: (factory: XMLInputFactory) => TreeBuilder<Built>
): readonly (readonly [string, Route<Built>])[] {
  return [
    ['SAX events', (factory, source) => buildFromSAX(factory, builderFor(factory).createSAXHandler(), source)],
    [
      'SAX events, asynchronously',
      async (factory, source) => {
        const handler = builderFor(factory).createSAXHandler();
        await new SAXParser(factory).parseAsync(source, handler);
        return handler.document;
      },
    ],
    [
      'SAX events through a filter with a locator of its own',
      (factory, source) =>
        buildFromSAX(
          factory,
          builderFor(factory).createSAXHandler(),
          source,
          (handler) => new XMLFilterImpl(new OwnLocatorFilter(new XMLFilterImpl(handler)))
        ),
    ],
  ];
}

/** The routes to a tree of one kind that are given event objects, which say where entities start and end if the factory asks. */
function eventRoutes<Built extends Tree>(
  builderFor: (factory: XMLInputFactory) => TreeBuilder<Built>
): readonly (readonly [string, Route<Built>])[] {
  return [
    ['event objects', (factory, source) => builderFor(factory).build(factory.createEventReader(source))],
    [
      'event objects, asynchronously',
      (factory, source) => builderFor(factory).buildAsync(factory.createAsyncEventReader(source)),
    ],
  ];
}

/** The routes to a tree of one kind through a delegate, which shows merged text whole. */
function delegateRoutes<Built extends Tree>(
  builderFor: (factory: XMLInputFactory) => TreeBuilder<Built>
): readonly (readonly [string, Route<Built>])[] {
  const delegateOf = (factory: XMLInputFactory, source: SourceObject) =>
    new StreamReaderDelegate(factory.createStreamReader(source));
  return [
    ['a delegate', (factory, source) => builderFor(factory).parse(delegateOf(factory, source))],
    [
      'SAX events of a delegate',
      (factory, source) => buildFromSAX(factory, builderFor(factory).createSAXHandler(), delegateOf(factory, source)),
    ],
  ];
}

const domBuilder = (factory: XMLInputFactory): TreeBuilder<Document> => new DocumentBuilder(factory);
const xdmBuilder = (factory: XMLInputFactory): TreeBuilder<XdmNode> => new XdmDocumentBuilder(factory);

/** The routes to a DOM tree that read the document themselves. */
export const DOM_CURSOR_ROUTES = cursorRoutes(domBuilder);

/** The routes to a DOM tree that are given SAX events. */
export const DOM_SAX_ROUTES = saxRoutes(domBuilder);

/** The routes to a DOM tree that are given events of either kind. */
export const DOM_EVENT_ROUTES = [...DOM_SAX_ROUTES, ...eventRoutes(domBuilder)];

/** Names each route to a tree of one kind with the kind. */
function named<Built extends Tree>(
  kind: string,
  builderFor: (factory: XMLInputFactory) => TreeBuilder<Built>
): (readonly [string, Route<Tree>])[] {
  return [cursorRoutes, delegateRoutes, saxRoutes, eventRoutes].flatMap((routes) =>
    routes(builderFor).map(([route, buildFrom]) => [`${kind}, from ${route}`, buildFrom] as const)
  );
}

/** Every route to a DOM tree and to an XDM tree. */
export const ROUTES: readonly (readonly [string, Route<Tree>])[] = [
  ...named('DOM', domBuilder),
  ...named('XDM', xdmBuilder),
];

/** The name and base URI of each element of a tree, in document order. */
export function elementBases(tree: Tree): string[] {
  if ('getElementsByTagName' in tree)
    return Array.from(tree.getElementsByTagName('*'), (element) => `${element.nodeName} ${element.baseURI}`);
  return [...tree.axis(Axis.DESCENDANT)]
    .filter((node) => node.kind === NodeKind.ELEMENT)
    .map((element) => `${element.localName} ${element.baseURI}`);
}

/** The name and base URI of each element and processing instruction of an XDM tree, in document order. */
export function nodeBases(tree: XdmNode): string[] {
  return [...tree.axis(Axis.DESCENDANT)]
    .filter(({ kind }) => kind === NodeKind.ELEMENT || kind === NodeKind.PROCESSING_INSTRUCTION)
    .map((node) => `${node.localName} ${node.baseURI}`);
}

/** The text of a tree's document element. */
export function textOf(tree: Tree): string {
  return 'documentElement' in tree ? (tree.documentElement?.textContent ?? '') : tree.stringValue;
}
