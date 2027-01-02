import { type SAXHandler, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter } from '@exemplarjs/test-support';
import type { InputOptions, Source } from '@exemplarjs/xml';
import { XMLInputFactory } from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';
import { type BuilderOptions, type Document, DocumentBuilder, type Element } from '@/index';

/** A filter that passes on a locator of its own. */
export const OwnLocatorFilter = createOwnLocatorFilter(XMLFilterImpl);

/** Builds a tree of a source by one route, with a factory's options and the builder's own. */
type Route = (source: Source, options?: InputOptions, builder?: BuilderOptions) => Document | Promise<Document>;

/** Builds a tree from the SAX events of a source or a reader, sent through the handler `wrap` puts before the builder's. */
export function buildFromSAX(
  source: Parameters<SAXParser['parse']>[0],
  options: InputOptions = {},
  {
    wrap = (handler) => handler,
    builder,
  }: { wrap?: (handler: SAXHandler) => SAXHandler; builder?: BuilderOptions } = {}
): Document {
  const factory = new XMLInputFactory(options);
  const handler = new DocumentBuilder(factory, builder).createSAXHandler();
  new SAXParser(factory).parse(source, wrap(handler));
  return handler.document;
}

/** Makes a route from what is done with a factory and a builder that uses it. */
function route(
  build: (source: Source, factory: XMLInputFactory, builder: DocumentBuilder) => ReturnType<Route>
): Route {
  return (source, options, builderOptions) => {
    const factory = new XMLInputFactory(options);
    return build(source, factory, new DocumentBuilder(factory, builderOptions));
  };
}

/** The ways to build a tree by reading a source with a cursor. */
export const CURSOR_ROUTES: readonly (readonly [string, Route])[] = [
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
];

/** The ways to build a tree from SAX events. */
export const SAX_ROUTES: readonly (readonly [string, Route])[] = [
  ['SAX events', (source, options, builder) => buildFromSAX(source, options, builder && { builder })],
  [
    'SAX events through a filter',
    (source, options, builder) =>
      buildFromSAX(source, options, { wrap: (handler) => new XMLFilterImpl(handler), ...(builder && { builder }) }),
  ],
  [
    'SAX events through a filter with a locator of its own',
    (source, options, builder) =>
      buildFromSAX(source, options, { wrap: (handler) => new OwnLocatorFilter(handler), ...(builder && { builder }) }),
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
];

/** The ways to build a tree from event objects. */
export const EVENT_ROUTES: readonly (readonly [string, Route])[] = [
  ['event objects', route((source, factory, builder) => builder.build(factory.createEventReader(source)))],
  [
    'event objects, asynchronously',
    route((source, factory, builder) => builder.buildAsync(factory.createAsyncEventReader(source))),
  ],
];

/** Every way to build a tree of a source. */
export const ROUTES = [...CURSOR_ROUTES, ...SAX_ROUTES, ...EVENT_ROUTES];

/** The name and base URI of each element, in document order. */
export function elementBases(document: Document): string[] {
  return ([...document.getElementsByTagName('*')] as Element[]).map(
    (element) => `${element.nodeName} ${element.baseURI}`
  );
}
