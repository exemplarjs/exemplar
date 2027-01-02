import { FAITHFUL_WRAPPERS, LATE_REBUILDING_WRAPPER, REBUILDING_WRAPPERS } from '@test/helpers/filters';
import { buildFromSAX, elementBases, OwnLocatorFilter } from '@test/helpers/trees';
import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { type Document, DocumentBuilder } from '@exemplarjs/dom';
import {
  type Attributes,
  AttributesImpl,
  type Locator,
  type SAXHandler,
  SAXParser,
  XMLFilterImpl,
} from '@exemplarjs/sax';
import { createLocatorDelegate } from '@exemplarjs/test-support';
import { Axis, NodeKind, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { XMLError } from '@exemplarjs/xml';

const TIMELY_WRAPPERS = [...FAITHFUL_WRAPPERS, ...REBUILDING_WRAPPERS];
const ALL_WRAPPERS = [...TIMELY_WRAPPERS, LATE_REBUILDING_WRAPPER];
const FILES: Files = {
  'file:///doc/ent/e.xml': `<s ${XI}><xi:include href="sub/p.xml"/><k/></s>`,
  'file:///doc/ent/sub/p.xml': '<p><q/></p>',
  'file:///doc/sub/p.xml': '<p><q/></p>',
};
const INCLUDE = '<xi:include href="sub/p.xml"/>';
const PART = 'file:///doc/sub/p.xml';

/** The URI a file is published at. */
const publish = (uri: string | undefined): string => String(uri).replace('file:///', 'https://h/');

/** Makes a builder of each kind, whose handlers hold a finished tree once their document has ended. */
const BUILDERS: readonly (readonly [
  string,
  () => { createSAXHandler(): SAXHandler & { readonly document: Document | XdmNode } },
])[] = [
  ['DOM', () => new DocumentBuilder()],
  ['XDM', () => new XdmDocumentBuilder()],
];

/** An external entity and an included file, each in a folder of its own, with processing instructions at the top and inside. */
const NESTED_FILES: Files = {
  'file:///doc/ent/e.xml': `<?top?><s ${XI}><?inside?><xi:include href="sub/p.xml"/><k/></s>`,
  'file:///doc/ent/sub/p.xml': '<?before?><p><?within?><q/></p>',
  'file:///doc/sub/p.xml': '<?before?><p><?within?><q/></p>',
};
const NESTED = `<!DOCTYPE a [<!ENTITY e SYSTEM "ent/e.xml">]><a ${XI}><b>&e;</b>${INCLUDE}<c/></a>`;
const ENTITY = 'file:///doc/ent/e.xml';

/** A filter that makes each `rec` element a document of its own, and passes on a locator of its own. */
class Splitter extends XMLFilterImpl {
  #locator: Locator | undefined;
  #depth = 0;
  /** What to do before each document starts. */
  protected beforeDocument(): void {
    // Nothing, unless a subclass changes the handler.
  }

  /** Passes the filter's own locator on again. */
  protected passLocator(): void {
    super.setDocumentLocator(createLocatorDelegate(this.#locator as Locator));
  }

  override setDocumentLocator(locator: Locator): void {
    this.#locator = locator;
    this.passLocator();
  }

  override startDocument(): void {
    // Each `rec` starts one.
  }

  override endDocument(): void {
    // Each `rec` ends one.
  }

  override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
    if (qName === 'rec') {
      this.beforeDocument();
      super.startDocument();
    }
    if (qName === 'rec' || this.#depth > 0) {
      this.#depth++;
      super.startElement(uri, localName, qName, attributes);
    }
  }

  override endElement(uri: string, localName: string, qName: string): void {
    if (this.#depth === 0) return;
    super.endElement(uri, localName, qName);
    if (--this.#depth === 0) super.endDocument();
  }
}

describe.each(BUILDERS)('the base URIs in a %s tree built through a SAX filter with XInclude', (_kind, newBuilder) => {
  const RECORDS = { systemId: MAIN, text: `<a ${XI}><rec n="1">${INCLUDE}</rec><rec n="2">${INCLUDE}</rec></a>` };
  const IN_RECORD = [`rec ${MAIN}`, `p ${PART}`, `q ${PART}`];

  it('are right in each document, when it makes several of one', () => {
    const handler = newBuilder().createSAXHandler();
    const documents: string[][] = [];
    const collecting = new (class extends XMLFilterImpl {
      override endDocument(): void {
        super.endDocument();
        documents.push(elementBases(handler.document));
      }
    })(handler);
    new SAXParser(factory(FILES)).parse(RECORDS, new Splitter(collecting));
    expect(documents).toEqual([IN_RECORD, IN_RECORD]);
  });

  it('are right when it has a new handler for each document', () => {
    const handlers: ReturnType<ReturnType<typeof newBuilder>['createSAXHandler']>[] = [];
    class SplitterToMany extends Splitter {
      protected override beforeDocument(): void {
        const handler = newBuilder().createSAXHandler();
        handlers.push(handler);
        this.handler = new OwnLocatorFilter(handler);
        this.passLocator();
      }
    }
    new SAXParser(factory(FILES)).parse(RECORDS, new SplitterToMany());
    expect(handlers.map(({ document }) => elementBases(document))).toEqual([IN_RECORD, IN_RECORD]);
  });

  it('are right when it gives its locator only as the document starts', () => {
    class DeferLocator extends XMLFilterImpl {
      #locator: Locator | undefined;

      override setDocumentLocator(locator: Locator): void {
        this.#locator = locator;
      }

      override startDocument(): void {
        super.setDocumentLocator(createLocatorDelegate(this.#locator as Locator, publish));
        super.startDocument();
      }
    }
    const source = { systemId: MAIN, text: '<!DOCTYPE a [<!ENTITY e SYSTEM "ent/e.xml">]><a>&e;<c/></a>' };
    const tree = buildFromSAX(
      factory(FILES),
      newBuilder().createSAXHandler(),
      source,
      (next) => new DeferLocator(next)
    );
    expect(elementBases(tree)).toEqual([
      'a https://h/doc/main.xml',
      's https://h/doc/ent/e.xml',
      'p https://h/doc/ent/sub/p.xml',
      'q https://h/doc/ent/sub/p.xml',
      'k https://h/doc/ent/e.xml',
      'c https://h/doc/main.xml',
    ]);
  });

  it('are those a locator gives that stands in for the parser’s', () => {
    class Proxying extends XMLFilterImpl {
      override setDocumentLocator(locator: Locator): void {
        const get = (target: Locator, key: keyof Locator) =>
          key === 'systemId' ? publish(target.systemId) : target[key];
        super.setDocumentLocator(new Proxy(locator, { get: get as ProxyHandler<Locator>['get'] & {} }));
      }
    }
    const source = { systemId: MAIN, text: `<a ${XI}>${INCLUDE}</a>` };
    const tree = buildFromSAX(factory(FILES), newBuilder().createSAXHandler(), source, (next) => new Proxying(next));
    expect(tree.baseURI).toBe('https://h/doc/main.xml');
    expect(elementBases(tree)).toEqual([
      'a https://h/doc/main.xml',
      'p https://h/doc/sub/p.xml',
      'q https://h/doc/sub/p.xml',
    ]);
  });

  it('are right after another file that it reads into the same handler', () => {
    /** Passes on only what is in a file. */
    class ContentOnly extends XMLFilterImpl {
      override setDocumentLocator(): void {
        // The handler keeps the one it has.
      }

      override startDocument(): void {
        // The content goes into the document being built.
      }

      override endDocument(): void {
        // As at the start.
      }
    }
    class Inserting extends XMLFilterImpl {
      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        super.startElement(uri, localName, qName, attributes);
        if (qName === 'insert') new SAXParser().parse('<inserted/>', new ContentOnly(this.handler));
      }
    }
    const files: Files = { 'file:///doc/e.xml': '<s/>' };
    const source = { systemId: MAIN, text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]><a>&e;<insert/>&e;<c/></a>' };
    const tree = buildFromSAX(factory(files), newBuilder().createSAXHandler(), source, (next) => new Inserting(next));
    expect(elementBases(tree)).toEqual([
      `a ${MAIN}`,
      's file:///doc/e.xml',
      `insert ${MAIN}`,
      `inserted ${MAIN}`,
      's file:///doc/e.xml',
      `c ${MAIN}`,
    ]);
  });

  it.each([
    ['the tree’s handler', (handler: SAXHandler, _filter: SAXHandler) => handler, (filter: SAXHandler) => filter],
    ['the same filter', (_handler: SAXHandler, filter: SAXHandler) => filter, (filter: SAXHandler) => filter],
    [
      'the second of two filters',
      (_handler: SAXHandler, filter: SAXHandler) => filter,
      (filter: SAXHandler) => new XMLFilterImpl(filter),
    ],
  ])('are a document’s own when its events come from elsewhere to %s after a parse', async (_to, pick, wrap) => {
    const failing = { systemId: MAIN, baseURI: 'file:///base/', text: '<a xml:base="x/"><b>' };
    const elsewhere = { lineNumber: 1, columnNumber: 1, publicId: undefined, xmlVersion: '1.0', encoding: undefined };
    const parses: ((parser: SAXParser, handler: SAXHandler) => unknown)[] = [
      (parser, handler) => expect(() => parser.parse(failing, handler)).toThrow(XMLError),
      (parser, handler) => expect(parser.parseAsync(failing, handler)).rejects.toThrow(XMLError),
      (parser, handler) => parser.parse({ systemId: MAIN, text: '<a/>' }, handler),
    ];
    for (const parse of parses) {
      const handler = newBuilder().createSAXHandler();
      const filter = new OwnLocatorFilter(handler);
      await parse(new SAXParser(factory(FILES)), wrap(filter));
      const target = pick(handler, filter);
      const locator = { ...elsewhere, systemId: 'file:///f.xml' };
      target.setDocumentLocator?.(locator);
      target.startDocument?.();
      target.externalEntityDecl?.('e', undefined, 'file:///e.xml');
      target.startElement?.('', 'f', 'f', new AttributesImpl());
      locator.systemId = 'file:///e.xml';
      target.startEntity?.('e');
      target.startElement?.('', 'g', 'g', new AttributesImpl());
      target.endElement?.('', 'g', 'g');
      target.endEntity?.('e');
      target.endElement?.('', 'f', 'f');
      target.endDocument?.();
      expect(elementBases(handler.document)).toEqual(['f file:///f.xml', 'g file:///e.xml']);
    }
  });

  it.each(ALL_WRAPPERS)('are right for an inclusion through %s', (_name, wrap) => {
    for (const fixupBaseURIs of [true, false]) {
      const source = { systemId: MAIN, text: `<a ${XI}>${INCLUDE}<c/></a>` };
      const inputFactory = factory(FILES, { settings: { fixupBaseURIs } });
      const included = fixupBaseURIs ? PART : MAIN;
      const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), source, wrap);
      expect(elementBases(tree)).toEqual([`a ${MAIN}`, `p ${included}`, `q ${included}`, `c ${MAIN}`]);
    }
  });

  it.each(TIMELY_WRAPPERS)('are right for an external entity and inclusions through %s', (_name, wrap) => {
    for (const fixupBaseURIs of [true, false]) {
      const source = { systemId: MAIN, text: NESTED };
      const inputFactory = factory(NESTED_FILES, { settings: { fixupBaseURIs } });
      const inEntity = fixupBaseURIs ? 'file:///doc/ent/sub/p.xml' : ENTITY;
      const inDocument = fixupBaseURIs ? PART : MAIN;
      const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), source, wrap);
      expect(elementBases(tree)).toEqual([
        `a ${MAIN}`,
        `b ${MAIN}`,
        `s ${ENTITY}`,
        `p ${inEntity}`,
        `q ${inEntity}`,
        `k ${ENTITY}`,
        `p ${inDocument}`,
        `q ${inDocument}`,
        `c ${MAIN}`,
      ]);
    }
  });

  it.each(TIMELY_WRAPPERS)('are right for an inclusion at the top of an external entity through %s', (_name, wrap) => {
    const files = { 'file:///doc/e.xml': `<xi:include ${XI} href="sub/p.xml"/>`, [PART]: '<p/>' };
    const source = { systemId: MAIN, text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]><a>&e;<c/></a>' };
    for (const fixupBaseURIs of [true, false]) {
      const inputFactory = factory(files, { settings: { fixupBaseURIs } });
      const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), source, wrap);
      const included = fixupBaseURIs ? PART : 'file:///doc/e.xml';
      expect(elementBases(tree)).toEqual([`a ${MAIN}`, `p ${included}`, `c ${MAIN}`]);
    }
  });

  it.each(TIMELY_WRAPPERS)(
    'are right for an element included again in its external entity through %s',
    (_name, wrap) => {
      const e = 'file:///doc/e.xml';
      const files = {
        [e]: `<p xml:id="p" ${XI}><xi:include href="sub/d.xml"/></p><b xml:base="k/"><xi:include ${XI} xpointer="p"/></b>`,
        'file:///doc/sub/d.xml': '<!DOCTYPE d [<!ENTITY f SYSTEM "t/f.xml">]><d>&f;</d>',
        'file:///doc/sub/t/f.xml': '<q/>',
      };
      // The document declares both names, as a handler may have only these to go by.
      const text = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY f SYSTEM "f.xml">]><a>&e;</a>';
      const source = { systemId: MAIN, text };
      const inD = (base: string, settled: boolean) => [
        `d ${settled ? base : 'file:///doc/sub/d.xml'}`,
        'q file:///doc/sub/t/f.xml',
      ];
      for (const fixupBaseURIs of [true, false]) {
        const inputFactory = factory(files, { settings: { fixupBaseURIs } });
        const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), source, wrap);
        const inB = 'file:///doc/k/';
        const again = fixupBaseURIs ? e : inB;
        expect(elementBases(tree)).toEqual([
          `a ${MAIN}`,
          `p ${e}`,
          ...inD(e, !fixupBaseURIs),
          `b ${inB}`,
          `p ${again}`,
          ...inD(again, !fixupBaseURIs),
        ]);
      }
    }
  );

  it.each(ALL_WRAPPERS)('are right for one external entity in another through %s', (_name, wrap) => {
    const files = { 'file:///doc/e.xml': '<s xml:base="x/"><t/>&f;</s><u/>', 'file:///doc/f.xml': '<v/>' };
    const text = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY f SYSTEM "f.xml">]><a> &e;<c/></a>';
    const tree = buildFromSAX(factory(files), newBuilder().createSAXHandler(), { systemId: MAIN, text }, wrap);
    const inX = 'file:///doc/x/';
    const inE = 'file:///doc/e.xml';
    expect(elementBases(tree)).toEqual([
      `a ${MAIN}`,
      `s ${inX}`,
      `t ${inX}`,
      'v file:///doc/f.xml',
      `u ${inE}`,
      `c ${MAIN}`,
    ]);
  });

  it.each(FAITHFUL_WRAPPERS)('are right in the entities of an included document through %s', (_name, wrap) => {
    const entities = '<!ENTITY e "<q/>"><!ENTITY f SYSTEM "f.xml"><!ENTITY g SYSTEM "g.xml">';
    const files = {
      [PART]: `<!DOCTYPE p [${entities}]><p><s xml:base="x/">&e;&f;&g;</s></p>`,
      'file:///doc/sub/f.xml': '<f/>',
      'file:///doc/sub/g.xml': '<g/>',
    };
    // The document gives two of the names to external entities of its own.
    const declared = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY f SYSTEM "f.xml">]>';
    const source = { systemId: MAIN, text: `${declared}<a ${XI}>${INCLUDE}</a>` };
    const tree = buildFromSAX(factory(files), newBuilder().createSAXHandler(), source, wrap);
    expect(elementBases(tree)).toEqual([
      `a ${MAIN}`,
      `p ${PART}`,
      's file:///doc/sub/x/',
      'q file:///doc/sub/x/',
      'f file:///doc/sub/f.xml',
      'g file:///doc/sub/g.xml',
    ]);
  });
});

describe('the base URIs of processing instructions in an XDM tree built with XInclude', () => {
  it.each(FAITHFUL_WRAPPERS)('are right through %s', (_name, wrap) => {
    for (const fixupBaseURIs of [true, false]) {
      const handler = new XdmDocumentBuilder().createSAXHandler();
      const inputFactory = factory(NESTED_FILES, { settings: { fixupBaseURIs } });
      buildFromSAX(inputFactory, handler, { systemId: MAIN, text: NESTED }, wrap);
      const instructions = [...handler.document.axis(Axis.DESCENDANT)].filter(
        ({ kind }) => kind === NodeKind.PROCESSING_INSTRUCTION
      );
      expect(instructions.map(({ localName, baseURI }) => `${localName} ${baseURI}`)).toEqual([
        `top ${ENTITY}`,
        `inside ${ENTITY}`,
        `before ${ENTITY}`,
        `within ${fixupBaseURIs ? 'file:///doc/ent/sub/p.xml' : ENTITY}`,
        `before ${MAIN}`,
        `within ${fixupBaseURIs ? PART : MAIN}`,
      ]);
    }
  });
});
