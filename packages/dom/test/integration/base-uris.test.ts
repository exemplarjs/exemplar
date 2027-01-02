import { build } from '@test/helpers/dom';
import { buildFromSAX, CURSOR_ROUTES, elementBases, ROUTES, SAX_ROUTES, OwnLocatorFilter } from '@test/helpers/routes';
import { resolver, spaceValidator } from '@test/helpers/stubs';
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
import { type Document, DocumentBuilder, type Element } from '@/index';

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

describe('the base URIs of elements in external entities (XML Base §4.2)', () => {
  const FILES = { 'sub/x.ent': 'text<b/>&i;&y;<d xml:base="own/"><e/></d>', 'y.ent': '<f/>' };
  const DTD = '<!DOCTYPE r [<!ENTITY i "<c/>"><!ENTITY x SYSTEM "sub/x.ent"><!ENTITY y SYSTEM "y.ent">]>';
  const SOURCE = {
    systemId: 'http://example.com/d.xml',
    text: `${DTD}<r xml:base="http://example.org/">1<a/>&x;2<k xml:base="k/">&i;</k>&x;<z/></r>`,
  };
  const IN_X = [
    'b http://example.com/sub/x.ent',
    'c http://example.com/sub/x.ent',
    'f http://example.com/y.ent',
    'd http://example.com/sub/own/',
    'e http://example.com/sub/own/',
  ];
  const EXPECTED = [
    'r http://example.org/',
    'a http://example.org/',
    ...IN_X,
    'k http://example.org/k/',
    'c http://example.org/k/',
    ...IN_X,
    'z http://example.org/',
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
        expect(elementBases(document)).toEqual(EXPECTED);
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
      expect(elementBases(tree)).toEqual([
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
      expect(elementBases(await buildFrom(source, options))).toEqual([
        'r http://example.com/d.xml',
        'x http://example.com/dtd/x.ent',
        'y http://example.com/dtd/sub/y.ent',
        'z http://example.com/d.xml',
      ]);
    });

    it('are null, as the document’s URI is, when no URI is known', async () => {
      const document = await buildFrom('<r/>', {});
      expect([document.documentURI, document.baseURI, ...elementBases(document)]).toEqual([null, null, 'r null']);
    });

    it('follow the document’s when the entity’s URI is unknown', async () => {
      const options: InputOptions = {
        accessExternalEntities: 'all',
        entityResolver: { resolveEntity: () => ({ text: '<x><y/></x>&i;<x xml:base="own/"/>' }) },
      };
      const dtd = '<!DOCTYPE r [<!ENTITY i "<i/>"><!ENTITY x SYSTEM "x.xml">]>';
      const based = await buildFrom(`${dtd}<r xml:base="http://r/">&x;<a>&x;&i;</a></r>`, options);
      const inX = ['x http://r/', 'y http://r/', 'i http://r/', 'x http://r/own/'];
      expect(elementBases(based)).toEqual(['r http://r/', ...inX, 'a http://r/', ...inX, 'i http://r/']);
      const document = await buildFrom({ systemId: 'd.xml', text: `${dtd}<r>&x;</r>` }, options);
      document.documentURI = 'file:///docs/d.xml';
      expect(document.getElementsByTagName('x').item(0)?.baseURI).toBe('file:///docs/d.xml');
    });
  });

  it.each([...CURSOR_ROUTES, ...SAX_ROUTES])('are the same without namespaces, from %s', async (_route, buildFrom) => {
    const document = await buildFrom(SOURCE, { ...resolverOptions(FILES), namespaceAware: false });
    expect(elementBases(document)).toEqual(EXPECTED);
  });

  it('are the document’s after a reference that is kept, whose entity only a validator reads', async () => {
    const source = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]><a xml:base="http://example.org/">&e;<b/></a>';
    const options = {
      ...resolverOptions({ 'e.xml': '<b/>' }),
      replaceEntityReferences: false,
      validator: spaceValidator,
    };
    for (const [route, buildFrom] of CURSOR_ROUTES) {
      const document = await buildFrom(source, options);
      const root = document.documentElement as Element;
      expect([root.firstChild?.nodeName, root.lastChild?.baseURI], route).toEqual(['e', 'http://example.org/']);
    }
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
      const builder = new DocumentBuilder(factory);
      const handler = builder.createSAXHandler();
      await new SAXParser(factory).parseAsync(source(), handler);
      const documents = {
        'the source': await builder.parseAsync(source()),
        'a reader': await builder.parseAsync(factory.createAsyncStreamReader(source())),
        'event objects': await builder.buildAsync(factory.createAsyncEventReader(source())),
        'SAX events': handler.document,
      };
      for (const [route, document] of Object.entries(documents))
        expect(elementBases(document), route).toEqual(EXPECTED);
    }
  });

  it('are the URI of each external entity from SAX events that come from another parser, whose locator gives it', () => {
    const builderHandler = new DocumentBuilder().createSAXHandler();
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
    expect(elementBases(builderHandler.document)).toEqual(first);
    sendDocument('i', 'e');
    const second = ['r http://r/', 'e http://r/', 'i file:///i.ent', 'i file:///i.ent', 'b http://r/'];
    expect(elementBases(builderHandler.document)).toEqual(second);
  });

  it('are right for a start tag a SAX filter holds back until the next event', () => {
    const source = {
      systemId: 'http://example.com/d.xml',
      text: '<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent">]><r>text<a>&x;</a><b/></r>',
    };
    const document = buildFromSAX(source, resolverOptions({ 'x.ent': '<x/>' }), {
      wrap: (handler) => new DeferStartTags(handler),
    });
    expect(elementBases(document)).toEqual([
      'r http://example.com/d.xml',
      'a http://example.com/d.xml',
      'x http://example.com/x.ent',
      'b http://example.com/d.xml',
    ]);
  });

  it('are those of each element’s own place when a SAX filter drops the ends of entities', () => {
    const files = { 'x.ent': '<x/>', 'e.ent': '&x;&i;' };
    const dtd = '<!DOCTYPE r [<!ENTITY i "<i/>"><!ENTITY x SYSTEM "x.ent"><!ENTITY e SYSTEM "e.ent">]>';
    const document = buildFromSAX(`${dtd}<r xml:base="http://r/">&x;<a/>&e;<b/></r>`, resolverOptions(files), {
      wrap: (handler) => new DropEntityEnds(handler),
    });
    expect(elementBases(document)).toEqual([
      'r http://r/',
      'x http://example.com/x.ent',
      'a http://r/',
      'x http://example.com/x.ent',
      'i http://example.com/e.ent',
      'b http://r/',
    ]);
  });

  it.each([false, true])(
    'are not kept in the content of an internal entity first used in one, with coalescing %s',
    (coalescing) => {
      const files = { 'e.xml': '<e/>&i;', 'o.xml': '<o/>' };
      const dtd =
        '<!DOCTYPE r [<!ENTITY i "text<i><c/></i>&j;&o;"><!ENTITY j "<j/>">' +
        '<!ENTITY e SYSTEM "e.xml"><!ENTITY o SYSTEM "o.xml">]>';
      const inE = ['e', 'i', 'c', 'j'].map((name) => `${name} http://example.com/e.xml`);
      const o = 'o http://example.com/o.xml';
      for (const replaceEntityReferences of [true, false]) {
        const document = build(`${dtd}<r xml:base="http://r/">&e;</r>`, {
          ...resolverOptions(files),
          coalescing,
          replaceEntityReferences,
        });
        const root = document.documentElement as Element;
        root.appendChild(document.createEntityReference('i'));
        root.appendChild(document.createEntityReference('e'));
        const inRoot = ['i', 'c', 'j'].map((name) => `${name} http://r/`);
        expect(elementBases(document)).toEqual(['r http://r/', ...inE, o, ...inRoot, o, ...inE, o]);
      }
    }
  );

  it('stay with an element when it is cloned, imported or adopted, as when it is moved', () => {
    const files = { 'e/e.xml': '<e xml:base="sub/"><f/></e><g/>' };
    const document = build(
      { systemId: 'http://example.com/d.xml', text: '<!DOCTYPE r [<!ENTITY e SYSTEM "e/e.xml">]><r>&e;</r>' },
      resolverOptions(files)
    );
    const target = build({ systemId: 'http://example.org/t.xml', text: '<t/>' });
    const root = document.documentElement as Element;
    const cloned = root.cloneNode(true);
    const copies = {
      original: root,
      cloned,
      'cloned with its document': document.cloneNode(true).documentElement as Element,
      'imported into its document': document.importNode(root, true),
      'imported into another': target.importNode(root, true),
      adopted: target.adoptNode(cloned) as Element,
    };
    for (const [copy, element] of Object.entries(copies)) {
      const bases = ([...element.getElementsByTagName('*')] as Element[]).map((e) => `${e.nodeName} ${e.baseURI}`);
      expect(bases, copy).toEqual([
        'e http://example.com/e/sub/',
        'f http://example.com/e/sub/',
        'g http://example.com/e/e.xml',
      ]);
    }
    const g = root.lastChild as Element;
    expect([g.cloneNode().baseURI, target.importNode(g).baseURI]).toEqual([g.baseURI, g.baseURI]);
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
      expect([document.documentURI, document.baseURI, ...elementBases(document)]).toEqual([
        SYSTEM_ID,
        resolved,
        `a ${resolved}sub/`,
        `b ${resolved}sub/c/`,
      ]);
    }
  });

  it('gives way to a document URI set later (DOM Level 3 baseURI)', () => {
    const document = build({ systemId: SYSTEM_ID, baseURI: 'http://b.org/', text: '<r/>' });
    document.documentURI = 'http://example.com/d.xml';
    expect([document.baseURI, document.documentElement?.baseURI]).toEqual([document.documentURI, document.documentURI]);
  });
});

describe('the base URI of a document read through a delegate or a filter that gives URIs of its own', () => {
  /** Builds a tree through a delegate, from its SAX events, and through a SAX filter, which give each URI as `changeURI` changes it. */
  function treesOf(
    source: SourceObject,
    options: InputOptions,
    changeURI: (uri: string | undefined) => string
  ): Document[] {
    class RelocatingDelegate extends StreamReaderDelegate {
      override location(): Location {
        const location = super.location();
        return { ...location, systemId: changeURI(location.systemId) };
      }
    }
    const RelocatingFilter = createOwnLocatorFilter(XMLFilterImpl, changeURI);
    const reader = () => new RelocatingDelegate(new XMLInputFactory(options).createStreamReader(source));
    return [
      new DocumentBuilder().parse(reader()),
      buildFromSAX(reader(), options),
      buildFromSAX(source, options, { wrap: (handler) => new RelocatingFilter(handler) }),
    ];
  }

  it.each<[string, string | undefined]>([
    ['the source has none', undefined],
    ['the source has another', 'file:///d.xml'],
  ])('is the URI they give, when %s', (_what, systemId) => {
    const source = { text: '<r><a xml:base="a/"/></r>', ...(systemId !== undefined && { systemId }) };
    for (const document of treesOf(source, {}, () => 'file:///moved/d.xml')) {
      expect([document.documentURI, document.baseURI]).toEqual(['file:///moved/d.xml', 'file:///moved/d.xml']);
      expect(elementBases(document)).toEqual(['r file:///moved/d.xml', 'a file:///moved/a/']);
    }
  });

  it('is the URI they give an external entity, for what is in it', () => {
    const source = {
      systemId: 'http://example.com/d.xml',
      text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e/e.ent">]><a>&e;<c/></a>',
    };
    const publish = (uri: string | undefined): string => String(uri).replace('http://example.com/', 'https://h/');
    for (const document of treesOf(source, resolverOptions({ 'e/e.ent': '<b/>' }), publish))
      expect(elementBases(document)).toEqual(['a https://h/d.xml', 'b https://h/e/e.ent', 'c https://h/d.xml']);
  });
});

describe('the base URI of an element a reader stands at (XML Base §4.2)', () => {
  const OPTIONS = resolverOptions({ 'e/e.ent': '<e><f xml:base="f/"><g/></f></e>&i;' });
  const SOURCE = {
    systemId: 'http://example.com/d.xml',
    text:
      '<!DOCTYPE a [<!ENTITY e SYSTEM "e/e.ent"><!ENTITY i "<i/>">]>' +
      '<a xml:base="a/"><b xml:base="b/"/><c/>&i;<d xml:base="http://example.org/d"><h/></d>&e;<j/></a>',
  };

  /** Builds a tree from SAX events of the element a reader stands at. */
  function saxTreeAt(
    factory: XMLInputFactory,
    source: SourceObject,
    index: number,
    wrap = (handler: SAXHandler) => handler
  ): Document {
    const handler = new DocumentBuilder(factory).createSAXHandler();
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
      const builder = new DocumentBuilder(factory);
      const expected = elementBases(builder.parse(source));
      expect(expected).toEqual([
        `a ${base}a/`,
        `b ${base}a/b/`,
        `c ${base}a/`,
        `i ${base}a/`,
        'd http://example.org/d',
        'h http://example.org/d',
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
          expect(elementBases(document)[0], `${expectedBase} from ${route}`).toBe(expectedBase);
        }
      }
    }
  );

  it('leaves the tree without a document URI, as it is only part of the document', () => {
    const factory = new XMLInputFactory(OPTIONS);
    expect(new DocumentBuilder(factory).parse(readerAt(factory, SOURCE, 1)).documentURI).toBeNull();
  });

  it('is that of the external entity an asynchronous reader comes to the element in', async () => {
    const factory = new XMLInputFactory({
      accessExternalEntities: 'all',
      entityResolver: { resolveEntity: async () => ({ systemId: 'http://e.org/e.ent', text: '<b/>' }) },
    });
    const text = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.ent">]><a xml:base="sub/">&e;</a>';
    const reader = factory.createAsyncStreamReader({ systemId: 'http://e.org/d.xml', text });
    while (reader.next() !== EventType.NEED_INPUT);
    expect(elementBases(await new DocumentBuilder(factory).parseAsync(reader))).toEqual(['b http://e.org/e.ent']);
  });

  it('takes in the xml:base of the elements above it without namespaces, defaults as the factory applies them', () => {
    const text =
      '<!DOCTYPE a [<!ATTLIST b xml:base CDATA "default/">]><a x:base="no" xml:base="sub/" base="no"><b><c/></b></a>';
    const source = { systemId: 'http://example.com/d.xml', text };
    const baseOf = (applyAttributeDefaults: boolean): unknown => {
      const factory = new XMLInputFactory({ namespaceAware: false, applyAttributeDefaults });
      return new DocumentBuilder(factory).parse(readerAt(factory, source, 2)).documentElement?.baseURI;
    };
    expect([baseOf(true), baseOf(false)]).toEqual(['http://example.com/sub/default/', 'http://example.com/sub/']);
  });

  it('starts from the base URI the source gives apart from its system id', () => {
    const source = {
      systemId: 'http://example.com/a.xml',
      baseURI: 'http://other.com/',
      text: '<a xml:base="b/"><c/></a>',
    };
    const factory = new XMLInputFactory();
    const bases = [0, 1].map((index) => elementBases(new DocumentBuilder().parse(readerAt(factory, source, index))));
    expect(bases).toEqual([['a http://other.com/b/', 'c http://other.com/b/'], ['c http://other.com/b/']]);
  });

  it('belongs to the tree’s document, so that the element takes another’s once it is adopted', () => {
    const factory = new XMLInputFactory();
    const source = { systemId: 'http://example.com/a.xml', text: '<a><b/></a>' };
    const document = new DocumentBuilder().parse(readerAt(factory, source, 1));
    const copy = document.cloneNode(true);
    expect([document.baseURI, copy.baseURI, copy.documentElement?.baseURI]).toEqual(
      [document, copy, copy].map(() => source.systemId)
    );
    const target = build({ systemId: 'http://example.org/t.xml', text: '<t/>' });
    expect(target.adoptNode(document.documentElement as Element)?.baseURI).toBe('http://example.org/t.xml');
  });

  it('is null when its document has none', () => {
    const reader = readerAt(new XMLInputFactory(), '<a><b/></a>', 1);
    expect(new DocumentBuilder().parse(reader).documentElement?.baseURI).toBeNull();
  });
});
