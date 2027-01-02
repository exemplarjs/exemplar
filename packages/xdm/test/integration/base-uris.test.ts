import { resolver } from '@test/helpers/resolver';
import { buildFromSAX, nodeBases, ROUTES, OwnLocatorFilter } from '@test/helpers/routes';
import { describe, expect, it } from 'vitest';
import { type Attributes, AttributesImpl, type SAXHandler, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter, readerAt, streamOf, utf8 } from '@exemplarjs/test-support';
import {
  type EntityResolver,
  EventType,
  type InputOptions,
  type Location,
  type SourceObject,
  XMLInputFactory,
} from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';
import { XdmDocumentBuilder, type XdmNode } from '@/index';

const NONE = new AttributesImpl();

/** Options that read external entities from a map of system ids to text, as if from below `base`. */
function resolverOptions(files: Readonly<Record<string, string>>, base = 'http://example.com/'): InputOptions {
  return { accessExternalEntities: 'all', entityResolver: resolver(files, base) };
}

/** A filter that defers each start tag until the event after it. */
class DeferStartTags extends XMLFilterImpl {
  #deferred: Parameters<XMLFilterImpl['startElement']> | undefined;

  #release(): void {
    const deferred = this.#deferred;
    this.#deferred = undefined;
    if (deferred !== undefined) super.startElement(...deferred);
  }

  override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
    this.#release();
    this.#deferred = [uri, localName, qName, new AttributesImpl(attributes)];
  }

  override characters(text: string): void {
    this.#release();
    super.characters(text);
  }

  override endElement(uri: string, localName: string, qName: string): void {
    this.#release();
    super.endElement(uri, localName, qName);
  }
}

/** A filter that drops the end of every entity. */
class DropEntityEnds extends XMLFilterImpl {
  override endEntity(): void {
    // Passes nothing on.
  }
}

describe('the base URIs of nodes in external entities (XML Base §4.2)', () => {
  const FILES = { 'sub/x.ent': 'text<b/><?p?>&i;&y;<d xml:base="own/"><e/><?q?></d>', 'y.ent': '<f/>' };
  const DTD = '<!DOCTYPE r [<!ENTITY i "<c/>"><!ENTITY x SYSTEM "sub/x.ent"><!ENTITY y SYSTEM "y.ent">]>';
  const SOURCE = {
    systemId: 'http://example.com/d.xml',
    text: `${DTD}<r xml:base="http://example.org/">1<a/>&x;2<k xml:base="k/">&i;</k>&x;<z/><?p?></r>`,
  };
  const IN_X = [
    'b http://example.com/sub/x.ent',
    'p http://example.com/sub/x.ent',
    'c http://example.com/sub/x.ent',
    'f http://example.com/y.ent',
    'd http://example.com/sub/own/',
    'e http://example.com/sub/own/',
    'q http://example.com/sub/own/',
  ];
  const EXPECTED = [
    'r http://example.org/',
    'a http://example.org/',
    ...IN_X,
    'k http://example.org/k/',
    'c http://example.org/k/',
    ...IN_X,
    'z http://example.org/',
    'p http://example.org/',
  ];

  describe.each(ROUTES)('in a tree built from %s', (_route, buildFrom) => {
    it.each([
      [false, false],
      [false, true],
      [true, false],
      [true, true],
    ])(
      'are the entity’s URI, and the document’s after it, with coalescing %s and reportEntityBoundaries %s',
      async (coalescing, reportEntityBoundaries) => {
        const document = await buildFrom(SOURCE, { ...resolverOptions(FILES), coalescing, reportEntityBoundaries });
        expect(nodeBases(document)).toEqual(EXPECTED);
      }
    );

    it('are an entity’s URI below an xml:base in another entity which the resolver gives the same URI', async () => {
      const entityResolver: EntityResolver = {
        resolveEntity: ({ systemId }) => ({
          systemId: 'http://example.com/bundle',
          text: systemId === 'x.ent' ? '<x xml:base="http://example.org/">&y;</x>' : '<y/>',
        }),
      };
      const text = '<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent"><!ENTITY y SYSTEM "y.ent">]><r>&x;</r>';
      const options: InputOptions = { accessExternalEntities: 'all', entityResolver };
      const tree = await buildFrom({ systemId: 'http://example.com/d.xml', text }, options);
      expect(nodeBases(tree)).toEqual([
        'r http://example.com/d.xml',
        'x http://example.org/',
        'y http://example.com/bundle',
      ]);
    });

    it('are an entity’s URI resolved against that of the DTD file which declares it (XML 1.0 §4.2.2)', async () => {
      const files: Readonly<Record<string, string>> = {
        'http://example.com/dtd/main.dtd': '<!ENTITY % more SYSTEM "sub/more.ent">%more;<!ENTITY x SYSTEM "x.ent">',
        'http://example.com/dtd/sub/more.ent': '<!ENTITY y SYSTEM "y.ent">',
        'http://example.com/dtd/x.ent': '<x/>&y;',
        'http://example.com/dtd/sub/y.ent': '<y/>',
      };
      const entityResolver: EntityResolver = {
        resolveEntity: ({ systemId = '', baseURI }) => {
          const uri = new URL(systemId, baseURI).href;
          return { systemId: uri, text: files[uri] ?? '' };
        },
      };
      const source = { systemId: 'http://example.com/d.xml', text: '<!DOCTYPE r SYSTEM "dtd/main.dtd"><r>&x;<z/></r>' };
      const options: InputOptions = { accessExternalDTD: 'all', accessExternalEntities: 'all', entityResolver };
      expect(nodeBases(await buildFrom(source, options))).toEqual([
        'r http://example.com/d.xml',
        'x http://example.com/dtd/x.ent',
        'y http://example.com/dtd/sub/y.ent',
        'z http://example.com/d.xml',
      ]);
    });

    it('are null, as the document’s URI is, when no URI is known', async () => {
      const document = await buildFrom('<r/>', {});
      expect([document.documentURI, document.baseURI, ...nodeBases(document)]).toEqual([null, null, 'r null']);
    });

    it('follow the document’s when the entity’s URI is unknown', async () => {
      const options: InputOptions = {
        accessExternalEntities: 'all',
        entityResolver: { resolveEntity: () => ({ text: '<x><y/></x>&i;<x xml:base="own/"/>' }) },
      };
      const dtd = '<!DOCTYPE r [<!ENTITY i "<i/>"><!ENTITY x SYSTEM "x.xml">]>';
      const document = await buildFrom(`${dtd}<r xml:base="http://r/">&x;<a>&x;&i;</a></r>`, options);
      const inX = ['x http://r/', 'y http://r/', 'i http://r/', 'x http://r/own/'];
      expect(nodeBases(document)).toEqual(['r http://r/', ...inX, 'a http://r/', ...inX, 'i http://r/']);
    });
  });

  it('are the same when the document and its entities arrive in pieces, after resolvers that answer with promises', async () => {
    const { systemId } = SOURCE;
    const inPieces = (text: string) => streamOf(utf8(text), 1);
    const source = () => ({ systemId, stream: inPieces(SOURCE.text) });
    for (const coalescing of [false, true]) {
      const factory = new XMLInputFactory({
        coalescing,
        reportEntityBoundaries: true,
        accessExternalEntities: 'all',
        entityResolver: {
          resolveEntity: async ({ systemId: reference = '', baseURI }) => ({
            systemId: new URL(reference, baseURI).href,
            stream: inPieces(FILES[reference as keyof typeof FILES]),
          }),
        },
      });
      const builder = new XdmDocumentBuilder(factory);
      const handler = builder.createSAXHandler();
      await new SAXParser(factory).parseAsync(source(), handler);
      const documents = {
        'the source': await builder.parseAsync(source()),
        'a reader': await builder.parseAsync(factory.createAsyncStreamReader(source())),
        'event objects': await builder.buildAsync(factory.createAsyncEventReader(source())),
        'SAX events': handler.document,
      };
      for (const [route, document] of Object.entries(documents)) expect(nodeBases(document), route).toEqual(EXPECTED);
    }
  });

  it('are the URI of each external entity from SAX events that come from another parser, whose locator gives it', () => {
    const builderHandler = new XdmDocumentBuilder().createSAXHandler();
    const handler: SAXHandler = builderHandler;
    const unset = { publicId: undefined, encoding: undefined };
    const locator = { ...unset, lineNumber: 1, columnNumber: 1, systemId: 'file:///main.xml', xmlVersion: '1.0' };
    const sendElement = (name: string): void => {
      handler.startElement?.('', name, name, NONE);
      handler.endElement?.('', name, name);
    };
    // The entity `e` holds a reference to `i`; one of the two is external.
    const sendEntity = (name: string, externalEntity: string): void => {
      const outer = locator.systemId;
      if (name === externalEntity) locator.systemId = `file:///${name}.ent`;
      handler.startEntity?.(name);
      sendElement(name);
      if (name === 'e') sendEntity('i', externalEntity);
      handler.endEntity?.(name);
      locator.systemId = outer;
    };
    const based = new AttributesImpl();
    based.addAttribute('http://www.w3.org/XML/1998/namespace', 'base', 'xml:base', 'CDATA', 'http://r/');
    const sendDocument = (externalEntity: string, internalEntity: string): void => {
      handler.setDocumentLocator?.(locator);
      handler.startDocument?.();
      handler.startDTD?.('r', undefined, undefined);
      handler.externalEntityDecl?.(externalEntity, undefined, `${externalEntity}.ent`);
      handler.internalEntityDecl?.(internalEntity, `<${internalEntity}/>`);
      handler.endDTD?.();
      handler.startElement?.('', 'r', 'r', based);
      sendEntity('e', externalEntity);
      sendEntity('i', externalEntity);
      sendElement('b');
      handler.endElement?.('', 'r', 'r');
      handler.endDocument?.();
    };
    sendDocument('e', 'i');
    const first = ['r http://r/', 'e file:///e.ent', 'i file:///e.ent', 'i http://r/', 'b http://r/'];
    expect(nodeBases(builderHandler.document)).toEqual(first);
    sendDocument('i', 'e');
    const second = ['r http://r/', 'e http://r/', 'i file:///i.ent', 'i file:///i.ent', 'b http://r/'];
    expect(nodeBases(builderHandler.document)).toEqual(second);
  });

  it('are right for a start tag a SAX filter holds back until the next event', () => {
    const source = {
      systemId: 'http://example.com/d.xml',
      text: '<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent">]><r>text<a>&x;</a><b/></r>',
    };
    const document = buildFromSAX(
      source,
      resolverOptions({ 'x.ent': '<x/>' }),
      (handler) => new DeferStartTags(handler)
    );
    expect(nodeBases(document)).toEqual([
      'r http://example.com/d.xml',
      'a http://example.com/d.xml',
      'x http://example.com/x.ent',
      'b http://example.com/d.xml',
    ]);
  });

  it('are those of each element’s own place when a SAX filter drops the ends of entities', () => {
    const files = { 'x.ent': '<x/>', 'e.ent': '&x;&i;' };
    const dtd = '<!DOCTYPE r [<!ENTITY i "<i/>"><!ENTITY x SYSTEM "x.ent"><!ENTITY e SYSTEM "e.ent">]>';
    const xml = `${dtd}<r xml:base="http://r/">&x;<a/>&e;<b/></r>`;
    const document = buildFromSAX(xml, resolverOptions(files), (handler) => new DropEntityEnds(handler));
    expect(nodeBases(document)).toEqual([
      'r http://r/',
      'x http://example.com/x.ent',
      'a http://r/',
      'x http://example.com/x.ent',
      'i http://example.com/e.ent',
      'b http://r/',
    ]);
  });
});

describe('the base URI a source gives apart from its system id', () => {
  const SYSTEM_ID = 'http://e.org/a.xml';

  it.each(ROUTES)('is the document’s, resolved against the system id, from %s', async (_route, buildFrom) => {
    for (const [baseURI, resolved] of [
      ['http://b.org/', 'http://b.org/'],
      ['rel/', 'http://e.org/rel/'],
    ] as const) {
      const document = await buildFrom({
        systemId: SYSTEM_ID,
        baseURI,
        text: '<a xml:base="sub/"><b xml:base="c/"/></a>',
      });
      expect([document.documentURI, document.baseURI, ...nodeBases(document)]).toEqual([
        SYSTEM_ID,
        resolved,
        `a ${resolved}sub/`,
        `b ${resolved}sub/c/`,
      ]);
    }
  });
});

describe('the base URI of a document read through a delegate or a filter that gives URIs of its own', () => {
  /** Builds a tree through a delegate, from its SAX events, and through a SAX filter, which give each URI as `changeURI` changes it. */
  function treesOf(
    source: SourceObject,
    options: InputOptions,
    changeURI: (uri: string | undefined) => string
  ): XdmNode[] {
    class RelocatingDelegate extends StreamReaderDelegate {
      override location(): Location {
        const location = super.location();
        return { ...location, systemId: changeURI(location.systemId) };
      }
    }
    const RelocatingFilter = createOwnLocatorFilter(XMLFilterImpl, changeURI);
    const reader = () => new RelocatingDelegate(new XMLInputFactory(options).createStreamReader(source));
    return [
      new XdmDocumentBuilder().parse(reader()),
      buildFromSAX(reader(), options),
      buildFromSAX(source, options, (handler) => new RelocatingFilter(handler)),
    ];
  }

  it.each<[string, string | undefined]>([
    ['the source has none', undefined],
    ['the source has another', 'file:///d.xml'],
  ])('is the URI they give, when %s', (_what, systemId) => {
    const source = { text: '<r><a xml:base="a/"/></r>', ...(systemId !== undefined && { systemId }) };
    for (const document of treesOf(source, {}, () => 'file:///moved/d.xml')) {
      expect([document.documentURI, document.baseURI]).toEqual(['file:///moved/d.xml', 'file:///moved/d.xml']);
      expect(nodeBases(document)).toEqual(['r file:///moved/d.xml', 'a file:///moved/a/']);
    }
  });

  it('is the URI they give an external entity, for what is in it', () => {
    const source = {
      systemId: 'http://example.com/d.xml',
      text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e/e.ent">]><a>&e;<c/></a>',
    };
    const publish = (uri: string | undefined): string => String(uri).replace('http://example.com/', 'https://h/');
    for (const document of treesOf(source, resolverOptions({ 'e/e.ent': '<b/><?p i?>' }), publish))
      expect(nodeBases(document)).toEqual([
        'a https://h/d.xml',
        'b https://h/e/e.ent',
        'p https://h/e/e.ent',
        'c https://h/d.xml',
      ]);
  });
});

describe('the base URI of an element a reader stands at (XML Base §4.2)', () => {
  const OPTIONS = resolverOptions({ 'e/e.ent': '<e><f xml:base="f/"><g/></f></e>&i;' });
  const SOURCE = {
    systemId: 'http://example.com/d.xml',
    text:
      '<!DOCTYPE a [<!ENTITY e SYSTEM "e/e.ent"><!ENTITY i "<i/>">]>' +
      '<a xml:base="a/"><b xml:base="b/"/><c/>&i;<d xml:base="HTTP://example.org/d"><h/></d>&e;<j/></a>',
  };

  /** Builds a tree from SAX events of the element a reader stands at. */
  function saxTreeAt(
    factory: XMLInputFactory,
    source: SourceObject,
    index: number,
    wrap = (handler: SAXHandler) => handler
  ): XdmNode {
    const handler = new XdmDocumentBuilder(factory).createSAXHandler();
    new SAXParser(factory).parse(readerAt(factory, source, index), wrap(handler));
    return handler.document;
  }

  it.each([
    ['its system id', undefined, 'http://example.com/'],
    ['a base URI of its own', 'http://b.org/', 'http://b.org/'],
  ])(
    'is the one it has in its document, however it is built, with a source that gives %s',
    async (_what, baseURI, base) => {
      const source = { ...SOURCE, ...(baseURI !== undefined && { baseURI }) };
      const factory = new XMLInputFactory(OPTIONS);
      const builder = new XdmDocumentBuilder(factory);
      const expected = nodeBases(builder.parse(source));
      expect(expected).toEqual([
        `a ${base}a/`,
        `b ${base}a/b/`,
        `c ${base}a/`,
        `i ${base}a/`,
        'd HTTP://example.org/d',
        'h HTTP://example.org/d',
        'e http://example.com/e/e.ent',
        'f http://example.com/e/f/',
        'g http://example.com/e/f/',
        'i http://example.com/e/e.ent',
        `j ${base}a/`,
      ]);
      for (const [index, expectedBase] of expected.entries()) {
        const documents = {
          'a reader': builder.parse(readerAt(factory, source, index)),
          'a reader, asynchronously': await builder.parseAsync(readerAt(factory, source, index)),
          'a delegate': builder.parse(new StreamReaderDelegate(readerAt(factory, source, index))),
          'SAX events': saxTreeAt(factory, source, index),
          'SAX events through a filter with a locator of its own': saxTreeAt(
            factory,
            source,
            index,
            (handler) => new OwnLocatorFilter(handler)
          ),
        };
        for (const [route, document] of Object.entries(documents)) {
          expect(nodeBases(document)[0], `${expectedBase} from ${route}`).toBe(expectedBase);
        }
      }
    }
  );

  it('leaves the tree without a document URI, as it is only part of the document', () => {
    const factory = new XMLInputFactory(OPTIONS);
    expect(new XdmDocumentBuilder(factory).parse(readerAt(factory, SOURCE, 1)).documentURI).toBeNull();
  });

  it('is that of the external entity an asynchronous reader comes to the element in', async () => {
    const factory = new XMLInputFactory({
      accessExternalEntities: 'all',
      entityResolver: { resolveEntity: async () => ({ systemId: 'http://e.org/e.ent', text: '<b/>' }) },
    });
    const text = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.ent">]><a xml:base="sub/">&e;</a>';
    const reader = factory.createAsyncStreamReader({ systemId: 'http://e.org/d.xml', text });
    while (reader.next() !== EventType.NEED_INPUT);
    expect(nodeBases(await new XdmDocumentBuilder(factory).parseAsync(reader))).toEqual(['b http://e.org/e.ent']);
  });

  it('starts from the base URI the source gives apart from its system id', () => {
    const source = {
      systemId: 'http://example.com/a.xml',
      baseURI: 'http://other.com/',
      text: '<a xml:base="b/"><c/></a>',
    };
    const factory = new XMLInputFactory();
    const bases = [0, 1].map((index) => nodeBases(new XdmDocumentBuilder().parse(readerAt(factory, source, index))));
    expect(bases).toEqual([['a http://other.com/b/', 'c http://other.com/b/'], ['c http://other.com/b/']]);
  });
});
