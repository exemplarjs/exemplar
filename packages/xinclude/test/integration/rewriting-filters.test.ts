import { copied, OneEventBehind, passEvents, rebuilt } from '@test/helpers/filters';
import { buildFromSAX, elementBases, nodeBases, textOf } from '@test/helpers/trees';
import { factory, type Files, MAIN } from '@test/helpers/xinclude';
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
import type { SourceObject, XMLEvent, XMLInputFactory } from '@exemplarjs/xml';

const ENTITY = 'file:///doc/e.xml';
const SUB = 'file:///doc/sub/';
const DOCTYPE = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY i "<i/><?in?>">]>';

/** Passes events on. */
type Wrap = (next: SAXHandler) => SAXHandler;

/** What builds trees of each kind. */
const BUILDERS: readonly (readonly [
  string,
  (inputFactory?: XMLInputFactory) => {
    build(events: Iterable<XMLEvent>): Document | XdmNode;
    createSAXHandler(): SAXHandler & { readonly document: Document | XdmNode };
  },
])[] = [
  ['DOM', (inputFactory) => new DocumentBuilder(inputFactory)],
  ['XDM', (inputFactory) => new XdmDocumentBuilder(inputFactory)],
];

/** A document that holds `content`, with the entities declared. */
const documentOf = (content: string): SourceObject => ({ systemId: MAIN, text: `${DOCTYPE}${content}` });

const SOURCE = documentOf('<a>&e;<c/></a>');

/** A locator that says only a URI, and the rest of a document's start. */
const locatorAt = (systemId: () => string | undefined): Locator => ({
  lineNumber: 1,
  columnNumber: 1,
  publicId: undefined,
  xmlVersion: '1.0',
  encoding: undefined,
  get systemId() {
    return systemId();
  },
});

/** Gives a file's URI under another host. */
const moved = (uri: string | undefined) => uri?.replace('file:///doc/', 'https://h/');

/** A handler with its own locator that rebuilds the attributes of the root only. */
const rebuildingRoot: Wrap = (next) => {
  const passing = passEvents(next, (locator) => createLocatorDelegate(locator));
  return {
    ...passing,
    startElement: (uri, localName, qName, attributes) =>
      next.startElement?.(uri, localName, qName, qName === 'a' ? rebuilt(attributes) : attributes),
  };
};

/** A handler that gives a new locator, which stays where it is, before each tag and processing instruction. */
const snapshotting: Wrap = (next) => {
  let parserLocator: Locator | undefined;
  const passOn = () => {
    const systemId = parserLocator?.systemId;
    next.setDocumentLocator?.(locatorAt(() => systemId));
  };
  return {
    ...passEvents(next, (locator) => locator),
    setDocumentLocator: (locator) => {
      parserLocator = locator;
      passOn();
    },
    startElement: (...tag) => {
      passOn();
      next.startElement?.(...tag);
    },
    processingInstruction: (...instruction) => {
      passOn();
      next.processingInstruction?.(...instruction);
    },
  };
};

describe.each(BUILDERS)('the base URIs in a %s tree of SAX events', (_kind, newBuilder) => {
  /** Builds the tree of a document that refers to an entity, through what `wrap` puts before the tree's handler. */
  const build = (content: string, files: Files, wrap: Wrap) =>
    elementBases(buildFromSAX(factory(files), newBuilder().createSAXHandler(), documentOf(content), wrap));

  /** A filter that leaves out the element `box`, and gives each `u` the name `v` or an element `w` around it. */
  class Rewriting extends XMLFilterImpl {
    readonly #wraps: boolean;

    constructor(handler: SAXHandler, wraps: boolean) {
      super(handler);
      this.#wraps = wraps;
    }

    override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
      if (qName === 'box') return;
      if (qName !== 'u') super.startElement(uri, localName, qName, attributes);
      else if (this.#wraps) {
        super.startElement('', 'w', 'w', new AttributesImpl());
        super.startElement(uri, localName, qName, attributes);
      } else super.startElement('', 'v', 'v', rebuilt(attributes));
    }

    override endElement(uri: string, localName: string, qName: string): void {
      if (qName === 'box') return;
      if (qName !== 'u') super.endElement(uri, localName, qName);
      else if (this.#wraps) {
        super.endElement(uri, localName, qName);
        super.endElement('', 'w', 'w');
      } else super.endElement('', 'v', 'v');
    }
  }

  it('are right when a filter leaves out the element around an entity and renames or wraps those in it', () => {
    const files = { [ENTITY]: '<u/><u/>' };
    const through = (wraps: boolean) => build('<a><box>&e;</box><c/></a>', files, (next) => new Rewriting(next, wraps));
    expect(through(false)).toEqual([`a ${MAIN}`, `v ${ENTITY}`, `v ${ENTITY}`, `c ${MAIN}`]);
    const wrapped = [`w ${ENTITY}`, `u ${ENTITY}`];
    expect(through(true)).toEqual([`a ${MAIN}`, ...wrapped, ...wrapped, `c ${MAIN}`]);
  });

  it('are right when a filter leaves out the root and rebuilds attributes', () => {
    class DropRoot extends XMLFilterImpl {
      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        if (qName !== 'a') super.startElement(uri, localName, qName, rebuilt(attributes));
      }

      override endElement(uri: string, localName: string, qName: string): void {
        if (qName !== 'a') super.endElement(uri, localName, qName);
      }
    }
    const files = { [ENTITY]: '<u/>' };
    expect(build('<a>&e;</a>', files, (next) => new DropRoot(next))).toEqual([`u ${ENTITY}`]);
  });

  it('are those the resolver gives files when only the root’s attributes are rebuilt', () => {
    const resolved = 'file:///cat/e.xml';
    const inputFactory = factory(
      {},
      { options: { entityResolver: { resolveEntity: () => ({ systemId: resolved, text: '<u>&i;</u>' }) } } }
    );
    const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), documentOf('<a>&e;</a>'), rebuildingRoot);
    expect(elementBases(tree)).toEqual([`a ${MAIN}`, `u ${resolved}`, `i ${resolved}`]);
  });

  it('are absolute when the DTD’s URIs are reported as written and only the root’s attributes are rebuilt', () => {
    const inputFactory = factory({ [ENTITY]: '<u>&i;</u>' });
    const handler = newBuilder().createSAXHandler();
    const tree = buildFromSAX(inputFactory, handler, documentOf('<a>&e;</a>'), rebuildingRoot, {
      resolveDTDURIs: false,
    });
    expect(elementBases(tree)).toEqual([`a ${MAIN}`, `u ${ENTITY}`, `i ${ENTITY}`]);
  });

  it('are right when one AttributesImpl is cleared for each tag and only some tags are copied into it', () => {
    const out = new AttributesImpl();
    const reusing = (attributes: Attributes) => {
      out.clear();
      if (attributes.length > 0) out.setAttributes(attributes);
      return out;
    };
    const handler = newBuilder().createSAXHandler();
    const filter = passEvents(handler, (locator) => locatorAt(() => moved(locator.systemId)), reusing);
    const parser = new SAXParser(factory({ [ENTITY]: '<u/>' }));
    parser.parse({ systemId: MAIN, text: '<a x="1"/>' }, filter);
    parser.parse(documentOf('<a>&e;</a>'), filter);
    expect(elementBases(handler.document)).toEqual(['a https://h/main.xml', 'u https://h/e.xml']);
  });

  it('are those of the document being read for attributes copied from another', () => {
    /** A filter that gives every `b` the attributes of the first `u` it saw. */
    class Reusing extends XMLFilterImpl {
      #firstAttributes: Attributes | undefined;

      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        if (qName === 'u') this.#firstAttributes ??= copied(attributes);
        super.startElement(uri, localName, qName, qName === 'b' ? (this.#firstAttributes ?? attributes) : attributes);
      }
    }
    const handler = newBuilder().createSAXHandler();
    const filter = new Reusing(handler);
    const parser = new SAXParser(factory({ [ENTITY]: '<u/>' }));
    parser.parse(documentOf('<a><c/>&e;</a>'), filter);
    parser.parse({ systemId: 'file:///other.xml', text: '<a><b/></a>' }, filter);
    expect(elementBases(handler.document)).toEqual(['a file:///other.xml', 'b file:///other.xml']);
  });

  it('are right for an element a filter puts around merged text that an entity follows', () => {
    class WrappingText extends XMLFilterImpl {
      override characters(text: string): void {
        super.startElement('', 'w', 'w', new AttributesImpl());
        super.characters(text);
        super.endElement('', 'w', 'w');
      }
    }
    const inputFactory = factory({ [ENTITY]: '<u/>' }, { options: { coalescing: true } });
    const source = documentOf('<a>text&e;<c/></a>');
    const tree = buildFromSAX(inputFactory, newBuilder().createSAXHandler(), source, (next) => new WrappingText(next));
    expect(elementBases(tree)).toEqual([`a ${MAIN}`, `w ${MAIN}`, `u ${ENTITY}`, `c ${MAIN}`]);
  });

  it('are right after an entity whose end a filter does not pass on, for attributes it rebuilds', () => {
    class DropEntityEnds extends XMLFilterImpl {
      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        super.startElement(uri, localName, qName, rebuilt(attributes));
      }

      override endEntity(): void {
        // Passes nothing on.
      }
    }
    const through = build('<a>&e;<c/>&i;</a>', { [ENTITY]: '<u/>' }, (next) => new DropEntityEnds(next));
    expect(through).toEqual([`a ${MAIN}`, `u ${ENTITY}`, `c ${MAIN}`, `i ${MAIN}`]);
  });

  it.each(['<a xml:base="x/"><b>', '<a xml:base="x/"/>'])('are not those of the last document, %s', (last) => {
    const handler = newBuilder().createSAXHandler();
    const source = { systemId: MAIN, baseURI: 'file:///base/', text: last };
    const parse = () => new SAXParser().parse(source, handler);
    if (last.endsWith('/>')) parse();
    else expect(parse).toThrow(expect.objectContaining({ code: 'WF_UNCLOSED_ELEMENT' }));
    handler.startDocument?.();
    handler.startElement?.('', 'b', 'b', new AttributesImpl());
    handler.endElement?.('', 'b', 'b');
    handler.endDocument?.();
    expect(elementBases(handler.document)).toEqual([`b ${MAIN}`]);
  });

  it('are alike in the documents a handler makes of like elements, with its own locator', () => {
    const handler = newBuilder().createSAXHandler();
    const bases: string[][] = [];
    new SAXParser().parse(documentOf('<a xml:base="sub/"><part/><part/></a>'), {
      setDocumentLocator: (locator) => handler.setDocumentLocator?.(createLocatorDelegate(locator)),
      startElement: (uri, localName, qName, attributes) => {
        if (qName !== 'part') return;
        handler.startDocument?.();
        handler.startElement?.(uri, localName, qName, attributes);
      },
      endElement: (uri, localName, qName) => {
        if (qName !== 'part') return;
        handler.endElement?.(uri, localName, qName);
        handler.endDocument?.();
        bases.push(elementBases(handler.document));
      },
    });
    expect(bases).toEqual([[`part ${MAIN}`], [`part ${MAIN}`]]);
  });
});

describe.each(BUILDERS)('the base URIs in a %s tree of SAX events a filter changes', (_kind, newBuilder) => {
  const FILES: Files = { [ENTITY]: '<s xml:base="sub/"><t/></s><u/>' };
  const BASES = [`a ${MAIN}`, `s ${SUB}`, `t ${SUB}`, `u ${ENTITY}`, `c ${MAIN}`];
  /** The bases with an element `w` of the filter's own around `t`. */
  const WRAPPED_BASES = BASES.toSpliced(2, 0, `w ${SUB}`);

  /** Builds the tree of a document through what `wrap` puts before the tree's handler. */
  const build = (wrap: Wrap, source = SOURCE, files = FILES) =>
    elementBases(buildFromSAX(factory(files), newBuilder().createSAXHandler(), source, wrap));

  /** A filter that puts an element of its own around each `t`. */
  class Wrapping extends XMLFilterImpl {
    override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
      if (qName === 't') super.startElement('', 'w', 'w', new AttributesImpl());
      super.startElement(uri, localName, qName, attributes);
    }

    override endElement(uri: string, localName: string, qName: string): void {
      super.endElement(uri, localName, qName);
      if (qName === 't') super.endElement('', 'w', 'w');
    }
  }

  /** One that does not pass on where entities start and end. */
  class WrappingWithoutEntities extends Wrapping {
    override startEntity(): void {
      // Not passed on.
    }

    override endEntity(): void {
      // Not passed on.
    }
  }

  it('are right in an element it puts into an entity, whether it tells of the entity or not', () => {
    expect(build((next) => new Wrapping(next))).toEqual(WRAPPED_BASES);
    expect(build((next) => new WrappingWithoutEntities(next))).toEqual(WRAPPED_BASES);
  });

  it('are right when only some attributes are rebuilt and the locator gives other URIs', () => {
    const moving = (locator: Locator) => locatorAt(() => moved(locator.systemId));
    const knownKeys = (locator: Locator) =>
      new Proxy(moving(locator), { get: (target, key) => (key in target ? target[key as keyof Locator] : undefined) });
    let count = 0;
    const sometimes = (attributes: Attributes) => (count++ % 2 === 0 ? rebuilt(attributes) : attributes);
    const always = (attributes: Attributes) => attributes;
    const expected = BASES.map((base) => base.replace('file:///doc/', 'https://h/'));
    for (const locatorOf of [moving, knownKeys]) {
      expect(build((next) => passEvents(next, locatorOf, always))).toEqual(expected);
      expect(build((next) => passEvents(next, locatorOf, sometimes))).toEqual(expected);
      expect(build((next) => passEvents(next, locatorOf, rebuilt))).toEqual(expected);
    }
  });

  it('are right when it gives a new locator, which stays where it is, at each start tag', () => {
    const wrap = (next: SAXHandler): SAXHandler => {
      let parserLocator: Locator | undefined;
      const passOn = () => {
        const systemId = parserLocator?.systemId;
        next.setDocumentLocator?.(locatorAt(() => systemId));
      };
      return {
        ...passEvents(next, (locator) => locator),
        setDocumentLocator: (locator) => {
          parserLocator = locator;
          passOn();
        },
        startElement: (uri, localName, qName, attributes) => {
          passOn();
          next.startElement?.(uri, localName, qName, rebuilt(attributes));
        },
      };
    };
    const files = { [ENTITY]: '<s xml:base="sub/">&g;&i;</s>', 'file:///doc/g.xml': '<g/>' };
    const text = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY g SYSTEM "g.xml"><!ENTITY i "<i/>">]><a>&e;</a>';
    expect(build(wrap, { systemId: MAIN, text }, files)).toEqual([
      `a ${MAIN}`,
      `s ${SUB}`,
      'g file:///doc/g.xml',
      `i ${SUB}`,
    ]);
  });

  it('are right in an external entity it tells of itself', () => {
    const PART = 'file:///doc/part.xml';
    class AddExternalEntity extends XMLFilterImpl {
      #file: string | undefined;

      override setDocumentLocator(locator: Locator): void {
        super.setDocumentLocator(locatorAt(() => this.#file ?? locator.systemId));
      }

      override endElement(uri: string, localName: string, qName: string): void {
        if (qName === 'a') {
          super.externalEntityDecl('part', undefined, PART);
          this.#file = PART;
          super.startEntity('part');
          super.startElement('', 'p', 'p', new AttributesImpl());
          super.endElement('', 'p', 'p');
          super.endEntity('part');
          this.#file = undefined;
        }
        super.endElement(uri, localName, qName);
      }
    }
    expect(build((next) => new AddExternalEntity(next))).toEqual([...BASES, `p ${PART}`]);
  });

  it('are right through a proxy of the tree’s handler that rebuilds attributes', () => {
    const wrap = (next: SAXHandler): SAXHandler =>
      new Proxy(next, {
        get(target, key) {
          const member = Reflect.get(target, key, target) as unknown;
          if (typeof member !== 'function') return member;
          return (...given: unknown[]) =>
            member.apply(
              target,
              key === 'startElement' ? [...given.slice(0, 3), rebuilt(given[3] as Attributes)] : given
            );
        },
      });
    expect(build(wrap)).toEqual(BASES);
  });

  it('are those of another document that a filter sends to a handler it has detached from the chain', () => {
    const handler = newBuilder().createSAXHandler();
    const filter = new XMLFilterImpl(handler);
    const first = new XMLFilterImpl(filter);
    class ReplaceDocument extends XMLFilterImpl {
      override startElement(): void {
        first.handler = {};
        filter.setDocumentLocator(locatorAt(() => 'file:///other.xml'));
        filter.startDocument();
        filter.startElement('', 'o', 'o', new AttributesImpl());
        filter.endElement('', 'o', 'o');
        filter.endDocument();
      }
    }
    new SAXParser(factory({})).parse({ systemId: MAIN, text: '<a/>' }, new ReplaceDocument(first));
    expect(elementBases(handler.document)).toEqual(['o file:///other.xml']);
  });

  it('do not split the text the filter reads, with coalescing', () => {
    class Rewording extends XMLFilterImpl {
      override characters(text: string): void {
        super.characters(text.replace('one two', '1 2'));
      }
    }
    const text = '<!DOCTYPE a [<!ENTITY w "two">]><a>one &w;<b/></a>';
    const handler = newBuilder().createSAXHandler();
    const inputFactory = factory({}, { options: { coalescing: true } });
    const tree = buildFromSAX(inputFactory, handler, { systemId: MAIN, text }, (next) => new Rewording(next));
    expect([textOf(tree), elementBases(tree)]).toEqual(['1 2', [`a ${MAIN}`, `b ${MAIN}`]]);
  });

  it('are right when it gives elements copies of the attributes of the elements around them', () => {
    /** A filter that hands the attributes of each element down to those in it, and puts an element around each `t`. */
    class HandingDown extends XMLFilterImpl {
      readonly #open: Attributes[] = [];

      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        const own = copied(attributes);
        const handed = new AttributesImpl(this.#open.at(-1) ?? own);
        if (qName === 't') super.startElement('', 'w', 'w', handed);
        const base = handed.index('xml:base');
        if (base >= 0) handed.removeAttribute(base);
        super.startElement(uri, localName, qName, attributes.length > 0 ? own : handed);
        this.#open.push(own);
      }

      override endElement(uri: string, localName: string, qName: string): void {
        super.endElement(uri, localName, qName);
        if (qName === 't') super.endElement('', 'w', 'w');
        this.#open.pop();
      }
    }
    const files = { [ENTITY]: '<u/><t/>' };
    expect(build((next) => new HandingDown(next), SOURCE, files)).toEqual([
      `a ${MAIN}`,
      `u ${ENTITY}`,
      `w ${ENTITY}`,
      `t ${ENTITY}`,
      `c ${MAIN}`,
    ]);
  });

  it('are right when it is one event behind, with copies of the attributes', () => {
    const wrap = (next: SAXHandler) => new OneEventBehind(next);
    for (const around of ['', 'text', '<b/>']) {
      const bases = BASES.toSpliced(1, 0, ...(around === '<b/>' ? [`b ${MAIN}`] : []));
      expect(build(wrap, documentOf(`<a>${around}&e;<c/></a>`))).toEqual(bases);
      const last = { [ENTITY]: '<s xml:base="sub/"><t/></s>' };
      const source = documentOf(`<a>${around}&e; </a>`);
      expect(build(wrap, source, last)).toEqual(bases.slice(0, -2));
      expect(build(wrap, source, { [ENTITY]: '<t/>' })).toEqual([...bases.slice(0, -4), `t ${ENTITY}`]);
    }
  });

  it('are right when another parser’s locator moves into an entity only after it is told to start', () => {
    const handler = newBuilder().createSAXHandler();
    const locator = {
      lineNumber: 1,
      columnNumber: 1,
      publicId: undefined,
      xmlVersion: '1.0',
      encoding: undefined,
      systemId: MAIN,
    };
    const start = (name: string) => handler.startElement?.('', name, name, new AttributesImpl());
    const end = (name: string) => handler.endElement?.('', name, name);
    handler.setDocumentLocator?.(locator);
    handler.startDocument?.();
    handler.startDTD?.('a', undefined, undefined);
    handler.externalEntityDecl?.('e', undefined, ENTITY);
    handler.externalEntityDecl?.('f', undefined, 'file:///doc/f.xml');
    handler.endDTD?.();
    start('a');
    handler.startEntity?.('e');
    locator.systemId = ENTITY;
    const sub = new AttributesImpl();
    sub.addAttribute('http://www.w3.org/XML/1998/namespace', 'base', 'xml:base', 'CDATA', 'sub/');
    handler.startElement?.('', 's', 's', sub);
    handler.startEntity?.('f');
    locator.systemId = 'file:///doc/f.xml';
    start('t');
    end('t');
    handler.endEntity?.('f');
    locator.systemId = ENTITY;
    end('s');
    start('u');
    end('u');
    handler.endEntity?.('e');
    locator.systemId = MAIN;
    end('a');
    handler.endDocument?.();
    expect(elementBases(handler.document)).toEqual([`a ${MAIN}`, `s ${SUB}`, 't file:///doc/f.xml', `u ${ENTITY}`]);
  });
});

describe('the base URIs in an XDM tree of SAX events', () => {
  const builder = new XdmDocumentBuilder();
  const FILES = { [ENTITY]: '<?top?><s xml:base="http://h/w/"><t/>&i;</s><u/>' };
  const BASES = [
    `a ${MAIN}`,
    `top ${ENTITY}`,
    's http://h/w/',
    't http://h/w/',
    'i http://h/w/',
    'in http://h/w/',
    `u ${ENTITY}`,
    `c ${MAIN}`,
  ];

  it.each([true, false])('are right with a new locator for each node, with resolveDTDURIs %s', (resolveDTDURIs) => {
    const tree = buildFromSAX(factory(FILES), builder.createSAXHandler(), SOURCE, snapshotting, { resolveDTDURIs });
    expect(nodeBases(tree)).toEqual(BASES);
  });

  /** A filter that gives every event only at the end of the document, as the ones of files with other URIs. */
  class Replaying extends XMLFilterImpl {
    readonly #copy: (attributes: Attributes) => Attributes;
    readonly #events: [systemId: string | undefined, event: () => void][] = [];
    #locator: Locator | undefined;
    #systemId: string | undefined;

    constructor(handler: SAXHandler, copy: (attributes: Attributes) => Attributes) {
      super(handler);
      this.#copy = copy;
    }

    #later(event: () => void): void {
      this.#events.push([moved(this.#locator?.systemId), event]);
    }

    override setDocumentLocator(locator: Locator): void {
      this.#locator = locator;
      super.setDocumentLocator(locatorAt(() => this.#systemId));
    }

    override startDocument(): void {
      this.#later(() => super.startDocument());
    }

    override externalEntityDecl(name: string, publicId: string | undefined, systemId: string): void {
      this.#later(() => super.externalEntityDecl(name, publicId, systemId));
    }

    override startEntity(name: string): void {
      this.#later(() => super.startEntity(name));
    }

    override endEntity(name: string): void {
      this.#later(() => super.endEntity(name));
    }

    override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
      const copy = this.#copy(attributes);
      this.#later(() => super.startElement(uri, localName, qName, copy));
    }

    override processingInstruction(target: string, data: string): void {
      this.#later(() => super.processingInstruction(target, data));
    }

    override endElement(uri: string, localName: string, qName: string): void {
      this.#later(() => super.endElement(uri, localName, qName));
    }

    override endDocument(): void {
      for (const [systemId, event] of this.#events) {
        this.#systemId = systemId;
        event();
      }
      super.endDocument();
    }
  }

  it.each([
    ['copies', copied],
    ['rebuilds', rebuilt],
  ])('are right when a filter replays the whole document with other URIs and %s attributes', (_what, copy) => {
    const wrap: Wrap = (next) => new Replaying(next, copy);
    const tree = buildFromSAX(factory(FILES), builder.createSAXHandler(), SOURCE, wrap);
    expect(nodeBases(tree)).toEqual(BASES.map((base) => base.replace('file:///doc/', 'https://h/')));
  });

  it.each([
    ['the parser’s locator', (locator: Locator) => locator],
    ['its own locator', (locator: Locator) => createLocatorDelegate(locator)],
  ])('are right when a filter with %s puts another document it parses at the top of an entity', (_what, locatorOf) => {
    const PART = 'file:///parts/p.xml';
    class InsertDocument extends XMLFilterImpl {
      #locator: Locator | undefined;

      override setDocumentLocator(locator: Locator): void {
        this.#locator = locator;
        super.setDocumentLocator(locatorOf(locator));
      }

      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        if (qName !== 'part') {
          super.startElement(uri, localName, qName, attributes);
          return;
        }
        const outer = this.#locator as Locator;
        const inner = new XMLFilterImpl(this);
        inner.startDocument = () => undefined;
        inner.endDocument = () => undefined;
        new SAXParser().parse({ systemId: PART, text: '<p><q/></p>' }, inner);
        this.setDocumentLocator(outer);
      }

      override endElement(uri: string, localName: string, qName: string): void {
        if (qName !== 'part') super.endElement(uri, localName, qName);
      }
    }
    const files = { [ENTITY]: '<part/><u/>' };
    const wrap: Wrap = (next) => new InsertDocument(next);
    const tree = buildFromSAX(factory(files), builder.createSAXHandler(), documentOf('<a>&e;<c/></a>'), wrap);
    expect(nodeBases(tree)).toEqual([`a ${MAIN}`, `p ${PART}`, `q ${PART}`, `u ${ENTITY}`, `c ${MAIN}`]);
  });

  it.each([
    ['declared with a relative URI', 'part.xml', true],
    ['its locator moves into only after telling of it', 'file:///doc/part.xml', false],
  ])('are right in an external entity of a filter’s own, %s', (_what, declared, movesFirst) => {
    const PART = 'file:///doc/part.xml';
    class AddExternalEntity extends XMLFilterImpl {
      #file: string | undefined;

      override setDocumentLocator(locator: Locator): void {
        super.setDocumentLocator(locatorAt(() => this.#file ?? locator.systemId));
      }

      override endElement(uri: string, localName: string, qName: string): void {
        super.externalEntityDecl('part', undefined, declared);
        if (movesFirst) this.#file = PART;
        super.startEntity('part');
        this.#file = PART;
        super.startElement('', 'p', 'p', new AttributesImpl());
        super.endElement('', 'p', 'p');
        super.processingInstruction('pi', '');
        super.endEntity('part');
        this.#file = undefined;
        super.endElement(uri, localName, qName);
      }
    }
    const source = { systemId: MAIN, text: '<a/>' };
    const tree = buildFromSAX(factory({}), builder.createSAXHandler(), source, (next) => new AddExternalEntity(next));
    expect(nodeBases(tree)).toEqual([`a ${MAIN}`, `p ${PART}`, `pi ${PART}`]);
  });

  it.each([true, false])(
    'are right for instructions a filter adds around entities or passes on late, coalescing %s',
    (coalescing) => {
      class AddInstructions extends XMLFilterImpl {
        #late: Parameters<XMLFilterImpl['processingInstruction']> | undefined;

        #release(): void {
          const late = this.#late;
          this.#late = undefined;
          if (late !== undefined) super.processingInstruction(...late);
        }

        override processingInstruction(target: string, data: string): void {
          this.#release();
          this.#late = [target, data];
        }

        override startEntity(name: string): void {
          this.#release();
          super.processingInstruction('before', '');
          super.startEntity(name);
          super.processingInstruction('first', '');
        }

        override endEntity(name: string): void {
          this.#release();
          super.endEntity(name);
          super.processingInstruction('after', '');
        }
      }
      const source = documentOf('<a xml:base="http://h/"><?p?>&e;</a>');
      const wrap: Wrap = (next) => new AddInstructions(next);
      const tree = buildFromSAX(
        factory({ [ENTITY]: '<u/><?q?>' }, { options: { coalescing } }),
        builder.createSAXHandler(),
        source,
        wrap
      );
      const inEntity = [`first ${ENTITY}`, `u ${ENTITY}`, `q ${ENTITY}`];
      expect(nodeBases(tree)).toEqual([
        'a http://h/',
        'p http://h/',
        'before http://h/',
        ...inEntity,
        'after http://h/',
      ]);
    }
  );

  it('are right when a filter tells of each entity’s start with the event after it and rebuilds attributes', () => {
    class DeferEntityStarts extends XMLFilterImpl {
      #entity: string | undefined;

      #release(): void {
        const entity = this.#entity;
        this.#entity = undefined;
        if (entity !== undefined) super.startEntity(entity);
      }

      override startEntity(name: string): void {
        this.#release();
        this.#entity = name;
      }

      override endEntity(name: string): void {
        this.#release();
        super.endEntity(name);
      }

      override startElement(uri: string, localName: string, qName: string, attributes: Attributes): void {
        this.#release();
        super.startElement(uri, localName, qName, rebuilt(attributes));
      }
    }
    const F = 'file:///doc/f.xml';
    const source = {
      systemId: MAIN,
      text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml"><!ENTITY f SYSTEM "f.xml"><!ENTITY i "<i/>">]><a>&e;</a>',
    };
    const wrap: Wrap = (next) => new DeferEntityStarts(next);
    const files = { [ENTITY]: '&f;<u xml:base="http://h/">&i;</u>', [F]: '<t/>' };
    const tree = buildFromSAX(factory(files), builder.createSAXHandler(), source, wrap);
    expect(nodeBases(tree)).toEqual([`a ${MAIN}`, `t ${F}`, 'u http://h/', 'i http://h/']);
    const inner = buildFromSAX(factory({ ...files, [ENTITY]: '&f;<u/>' }), builder.createSAXHandler(), source, wrap);
    expect(nodeBases(inner)).toEqual([`a ${MAIN}`, `t ${F}`, `u ${ENTITY}`]);
  });

  it('are those of the locations proxies of event objects give', () => {
    const inputFactory = factory(FILES, { options: { reportEntityBoundaries: true } });
    const events = [...inputFactory.createEventReader(SOURCE)].map(
      (event) =>
        new Proxy(event, {
          get(target, key) {
            if (key === 'location') return { ...target.location, systemId: moved(target.location.systemId) };
            const member = target[key as keyof XMLEvent] as unknown;
            return typeof member === 'function' ? (member.bind(target) as unknown) : member;
          },
        })
    );
    expect(nodeBases(builder.build(events))).toEqual(BASES.map((base) => base.replace('file:///doc/', 'https://h/')));
  });
});

describe('the base URIs of processing instructions in an XDM tree of SAX events a filter changes', () => {
  const files = { [ENTITY]: '<s xml:base="sub/"><?in?></s><?top?>' };

  /** The instructions' base URIs, in a tree built through what `wrap` puts before its handler. */
  function instructionBases(wrap: Wrap): string[] {
    const tree = buildFromSAX(factory(files), new XdmDocumentBuilder().createSAXHandler(), SOURCE, wrap);
    return [...tree.axis(Axis.DESCENDANT)]
      .filter(({ kind }) => kind === NodeKind.PROCESSING_INSTRUCTION)
      .map(({ localName, baseURI }) => `${localName} ${baseURI}`);
  }

  it('are right whether it passes attributes on or rebuilds them, and whatever its locator', () => {
    for (const attributesOf of [copied, rebuilt, (attributes: Attributes) => attributes]) {
      for (const locatorOf of [(locator: Locator) => locator, (locator: Locator) => createLocatorDelegate(locator)])
        expect(instructionBases((next) => passEvents(next, locatorOf, attributesOf))).toEqual([
          `in ${SUB}`,
          `top ${ENTITY}`,
        ]);
    }
  });

  it('are those of the element around them when it rebuilds attributes and does not tell of entities', () => {
    const wrap = (next: SAXHandler): SAXHandler => ({
      ...passEvents(next, (locator) => locator, rebuilt),
      startEntity: () => undefined,
      endEntity: () => undefined,
    });
    expect(instructionBases(wrap)[0]).toBe(`in ${SUB}`);
  });
});

describe.each(BUILDERS)('the SAX handler of a %s tree', (_kind, newBuilder) => {
  const BROKEN = { systemId: MAIN, text: '<a><b></a>' };

  it.each([
    ['itself', (handler: SAXHandler) => handler],
    ['a filter', (handler: SAXHandler) => new XMLFilterImpl(handler)],
  ])('has the error methods a program adds to it called, given to the parser as %s', (_what, wrap) => {
    const errors: string[] = [];
    const handler = Object.assign(newBuilder().createSAXHandler(), {
      fatalError: (error: { code: string }) => void errors.push(error.code),
    });
    expect(() => new SAXParser(factory({})).parse(BROKEN, wrap(handler))).toThrow(
      expect.objectContaining({ code: 'WF_END_TAG_MISMATCH' })
    );
    expect(errors).toEqual(['WF_END_TAG_MISMATCH']);
  });

  it('can be a proxy that takes every key it is asked for to be a string', () => {
    const files = { [ENTITY]: '<u/>' };
    const asked = new Set<string>();
    const logging: Wrap = (next) =>
      new Proxy(next, {
        get(target, key) {
          asked.add(`get ${key as string}`);
          const member = target[key as keyof SAXHandler] as unknown;
          return typeof member === 'function' ? (member.bind(target) as unknown) : member;
        },
      });
    for (const wrap of [logging, (next: SAXHandler) => new XMLFilterImpl(logging(next))]) {
      const tree = buildFromSAX(factory(files), newBuilder().createSAXHandler(), documentOf('<a>&e;</a>'), wrap);
      expect(elementBases(tree)).toEqual([`a ${MAIN}`, `u ${ENTITY}`]);
    }
    expect(asked).toContain('get startElement');
  });

  it('builds a tree without base URIs when given no locator', () => {
    const handler = newBuilder().createSAXHandler();
    const filter = new XMLFilterImpl(handler);
    for (const [first, none] of [handler, filter].flatMap((each) => [
      [each, undefined] as const,
      [each, null] as const,
    ])) {
      first.setDocumentLocator?.(none as unknown as Locator);
      first.startDocument?.();
      first.startElement?.('', 'a', 'a', new AttributesImpl());
      first.endElement?.('', 'a', 'a');
      first.endDocument?.();
      expect(elementBases(handler.document)[0]).toMatch(/^a (null|undefined)$/);
    }
  });
});
