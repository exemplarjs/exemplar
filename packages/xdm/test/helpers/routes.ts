import { type SAXHandler, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter } from '@exemplarjs/test-support';
import { type InputOptions, type Source, XMLInputFactory } from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';
import { Axis, NodeKind, XdmDocumentBuilder, type XdmNode } from '@/index';

/** A filter that passes on a locator of its own. */
export const OwnLocatorFilter = createOwnLocatorFilter(XMLFilterImpl);

/** Builds a tree of a source by one route, with a factory's options. */
type Route = (source: Source, options?: InputOptions) => XdmNode | Promise<XdmNode>;

/** Builds a tree from the SAX events of a source or a reader, sent through the handler `wrap` puts before the builder's. */
export function buildFromSAX(
  source: Parameters<SAXParser['parse']>[0],
  options: InputOptions = {},
  wrap: (handler: SAXHandler) => SAXHandler = (handler) => handler
): XdmNode {
  const factory = new XMLInputFactory(options);
  const handler = new XdmDocumentBuilder(factory).createSAXHandler();
  new SAXParser(factory).parse(source, wrap(handler));
  return handler.document;
}

/** Makes a route from what is done with a factory and a builder that uses it. */
function route(
  build: (source: Source, factory: XMLInputFactory, builder: XdmDocumentBuilder) => ReturnType<Route>
): Route {
  return (source, options) => {
    const factory = new XMLInputFactory(options);
    return build(source, factory, new XdmDocumentBuilder(factory));
  };
}

/** Every way to build a tree of a source. */
export const ROUTES: readonly (readonly [string, Route])[] = [
  ['the source', route((source, _, builder) => builder.parse(source))],
  ['the source, asynchronously', route((source, _, builder) => builder.parseAsync(source))],
  ['a reader', route((source, factory, builder) => builder.parse(factory.createStreamReader(source)))],
  [
    'an asynchronous reader',
    route((source, factory, builder) => builder.parseAsync(factory.createAsyncStreamReader(source))),
  ],
  [
    'a delegate',
    route((source, factory, builder) => builder.parse(new StreamReaderDelegate(factory.createStreamReader(source)))),
  ],
  ['SAX events', (source, options) => buildFromSAX(source, options)],
  [
    'SAX events through a filter',
    (source, options) => buildFromSAX(source, options, (handler) => new XMLFilterImpl(handler)),
  ],
  [
    'SAX events through a filter with a locator of its own',
    (source, options) => buildFromSAX(source, options, (handler) => new OwnLocatorFilter(handler)),
  ],
  [
    'SAX events, asynchronously',
    route(async (source, factory, builder) => {
      const handler = builder.createSAXHandler();
      await new SAXParser(factory).parseAsync(source, handler);
      return handler.document;
    }),
  ],
  [
    'SAX events of a delegate',
    route((source, factory, builder) => {
      const handler = builder.createSAXHandler();
      new SAXParser(factory).parse(new StreamReaderDelegate(factory.createStreamReader(source)), handler);
      return handler.document;
    }),
  ],
  ['event objects', route((source, factory, builder) => builder.build(factory.createEventReader(source)))],
  [
    'event objects, asynchronously',
    route((source, factory, builder) => builder.buildAsync(factory.createAsyncEventReader(source))),
  ],
];

/** The name and base URI of each element and processing instruction, in document order. */
export function nodeBases(document: XdmNode): string[] {
  return [...document.axis(Axis.DESCENDANT)]
    .filter((node) => node.kind === NodeKind.ELEMENT || node.kind === NodeKind.PROCESSING_INSTRUCTION)
    .map((node) => `${node.localName} ${node.baseURI}`);
}
