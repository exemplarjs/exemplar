import { buildFromSAX, elementBases, OwnLocatorFilter } from '@test/helpers/trees';
import { factory, type Files, MAIN, read, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { canonicalize, type CanonicalMethod } from '@exemplarjs/canonical';
import { type Document, DocumentBuilder, XMLSerializer } from '@exemplarjs/dom';
import { type SAXHandler, XMLFilterImpl } from '@exemplarjs/sax';
import { createOwnLocatorFilter, readerAt } from '@exemplarjs/test-support';
import { Axis, NodeKind, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import {
  EventType,
  IllegalStateError,
  type Location,
  type SourceObject,
  type StreamReader,
  XMLInputFactory,
} from '@exemplarjs/xml';
import { StreamReaderDelegate } from '@exemplarjs/xml/filters';

const FILES: Files = {
  'file:///doc/part.xml': '<p xmlns:q="urn:q" xml:lang="de"><q:t a="1"><u/></q:t></p>',
  'file:///doc/plain.xml': '<plain><child xml:space="default"><leaf/></child></plain>',
  'file:///doc/sub/outer.xml':
    `<o xmlns="urn:o" ${XI} xml:lang="fr"><m xml:base="deep/"><xi:include href="../../plain.xml"/>` +
    '<xi:include href="../../part.xml"/></m></o>',
  'file:///doc/ent/outer.xml': `<!DOCTYPE o [<!ENTITY x SYSTEM "sub/x.ent">]><o ${XI} xml:base="b/">&x;</o>`,
  'file:///doc/ent/sub/x.ent':
    '<v/><w xml:base="c/"><xi:include href="../../../part.xml"/><v/></w><xi:include href="../../part.xml"/>',
  'file:///doc/middle.xml':
    '<a xmlns:n="urn:n" xmlns="urn:d" xml:lang="en" xml:space="preserve" xml:base="b/"><b xml:base="c/"><n:s>' +
    '<e xml:base="d/"><f/></e></n:s></b></a>',
};

/** Documents whose elements are read on their own, by where the elements come from. */
const DOCUMENTS: readonly (readonly [string, string])[] = [
  ['in no inclusion', `<r ${XI} xml:lang="en"><s xmlns="urn:s" xml:base="x/"><t xmlns="" xml:base="y/"/></s></r>`],
  ['in an included document', `<r ${XI} xml:space="preserve" xml:base="up/"><xi:include href="../part.xml"/><s/></r>`],
  ['in nested included documents', `<r ${XI} xmlns="urn:r" xml:lang="en"><xi:include href="sub/outer.xml"/></r>`],
  [
    'in part of another document',
    `<r ${XI} xmlns:n="urn:other" xml:lang="de"><xi:include href="middle.xml" xpointer="element(/1/1/1)"/><s/></r>`,
  ],
  [
    'in part of another document’s inclusion',
    `<r ${XI} xmlns="urn:r"><xi:include href="sub/outer.xml" xpointer="element(/1/1/1/1)"/></r>`,
  ],
  [
    'in part of its own document',
    `<r ${XI} xml:base="x/"><s xmlns:s="urn:s" xml:lang="en" xml:space="preserve"><s:t><u/></s:t></s>` +
      '<xi:include xpointer="element(/1/1/1)"/></r>',
  ],
  ['in an external entity of an included document', `<r ${XI} xml:base="x/"><xi:include href="../ent/outer.xml"/></r>`],
  [
    'in a fallback',
    `<r ${XI} xml:base="x/"><xi:include href="none" xml:base="i/" xmlns:i="urn:i"><xi:fallback xml:space="preserve" ` +
      'xmlns:f="urn:f"><i:s xml:base="y/"><f:t/></i:s></xi:fallback></xi:include></r>',
  ],
  [
    'in a document a fallback includes',
    `<r ${XI} xml:base="x/"><xi:include href="none"><xi:fallback xml:space="preserve" xmlns:q="urn:q">` +
      '<xi:include href="../part.xml"/></xi:fallback></xi:include></r>',
  ],
];

/** A DOM tree and an XDM tree of the same content. */
type Trees = [document: Document, tree: XdmNode];

/** The elements of an XDM tree, in document order. */
function xdmElements(document: XdmNode): XdmNode[] {
  return [...document.axis(Axis.DESCENDANT)].filter((node) => node.kind === NodeKind.ELEMENT);
}

describe('the namespaces and xml: attributes of an included element a reader stands at', () => {
  /** Each element of a document canonicalized on its own, reading the document again for each. */
  function canonicalForms(inputFactory: XMLInputFactory, source: SourceObject, method: CanonicalMethod): string[] {
    const { length } = xdmElements(new XdmDocumentBuilder(inputFactory).parse(source));
    return Array.from({ length }, (_, index) => canonicalize(readerAt(inputFactory, source, index), { method }));
  }

  it.each(DOCUMENTS)(
    'are those of its place in the result when it is canonicalized, %s (C14N §2.4)',
    (_where, text) => {
      const source = { text, systemId: MAIN };
      const result = { text: read(FILES, text), systemId: MAIN };
      for (const method of ['c14n', 'c14n11', 'exc-c14n'] as const)
        expect(canonicalForms(factory(FILES), source, method)).toEqual(
          canonicalForms(new XMLInputFactory(), result, method)
        );
    }
  );

  it.each(DOCUMENTS)('are in scope in a tree built from it, %s', (_where, text) => {
    const source = { text, systemId: MAIN };
    const result = { text: read(FILES, text), systemId: MAIN };
    const scopeOf = (element: XdmNode | undefined): string[] =>
      (element?.inScopeNamespaces() ?? []).map(({ prefix, uri }) => `${prefix}=${uri}`).toSorted();
    const expected = xdmElements(new XdmDocumentBuilder().parse(result)).map((element) => scopeOf(element));
    const scopes = expected.map((_, index) => {
      const reader = readerAt(factory(FILES), source, index);
      return scopeOf(new XdmDocumentBuilder().parse(reader).children()[0]);
    });
    expect(scopes).toEqual(expected);
  });

  it('include those of the included document’s ancestors and those around the xi:include', () => {
    const files: Files = { 'file:///doc/part.xml': '<p xmlns:q="urn:q" xml:lang="de"><q:x/></p>' };
    const text = `<r ${XI} xmlns="urn:r" xmlns:o="urn:o" xml:space="preserve"><xi:include href="part.xml"/></r>`;
    const newReader = () => readerAt(factory(files), { text, systemId: MAIN }, 2);
    const document = new DocumentBuilder().parse(newReader());
    expect(new XMLSerializer().serializeToString(document)).toBe(`<q:x ${XI} xmlns:o="urn:o" xmlns:q="urn:q"/>`);
    expect(canonicalize(newReader())).toBe(
      `<q:x xmlns:o="urn:o" xmlns:q="urn:q" ${XI} xml:base="part.xml" xml:lang="de" xml:space="preserve"></q:x>`
    );
  });
});

describe('the base URI of an included element a reader stands at (XML Base §4.2)', () => {
  /** The routes that build a DOM and an XDM tree from a reader part-way through a document. */
  const READER_ROUTES: readonly (readonly [
    string,
    (inputFactory: XMLInputFactory, newReader: () => StreamReader) => Trees,
  ])[] = [
    [
      'a reader',
      (inputFactory, newReader) => [
        new DocumentBuilder(inputFactory).parse(newReader()),
        new XdmDocumentBuilder(inputFactory).parse(newReader()),
      ],
    ],
    [
      'a delegate',
      (inputFactory, newReader) => [
        new DocumentBuilder(inputFactory).parse(new StreamReaderDelegate(newReader())),
        new XdmDocumentBuilder(inputFactory).parse(new StreamReaderDelegate(newReader())),
      ],
    ],
    [
      'SAX events',
      (inputFactory, newReader) => [
        buildFromSAX(inputFactory, new DocumentBuilder(inputFactory).createSAXHandler(), newReader()),
        buildFromSAX(inputFactory, new XdmDocumentBuilder(inputFactory).createSAXHandler(), newReader()),
      ],
    ],
    [
      'SAX events through a filter with a locator of its own',
      (inputFactory, newReader) => {
        const wrap = (handler: SAXHandler): SAXHandler => new OwnLocatorFilter(handler);
        return [
          buildFromSAX(inputFactory, new DocumentBuilder(inputFactory).createSAXHandler(), newReader(), wrap),
          buildFromSAX(inputFactory, new XdmDocumentBuilder(inputFactory).createSAXHandler(), newReader(), wrap),
        ];
      },
    ],
  ];

  /** Expects each element built on its own to have the base URI it has in the whole document's tree of its kind. */
  function expectBasesOfResult(source: SourceObject, buildFrom: (typeof READER_ROUTES)[number][1]): void {
    for (const fixupBaseURIs of [true, false]) {
      const inputFactory = factory(FILES, { settings: { fixupBaseURIs } });
      const elements = [...new DocumentBuilder(inputFactory).parse(source).getElementsByTagName('*')];
      const nodes = xdmElements(new XdmDocumentBuilder(inputFactory).parse(source));
      for (const [index, element] of elements.entries()) {
        const [document, tree] = buildFrom(inputFactory, () => readerAt(inputFactory, source, index));
        expect(
          [document.documentElement?.baseURI, tree.children()[0]?.baseURI],
          `${element.nodeName} at ${index}, fix-ups ${fixupBaseURIs}`
        ).toEqual([element.baseURI, nodes[index]?.baseURI]);
      }
    }
  }

  describe.each(READER_ROUTES)('in a tree built from %s', (_route, buildFrom) => {
    it.each(DOCUMENTS)('is the one it has in the result, with or without fix-ups, %s', (_where, text) => {
      expectBasesOfResult({ text, systemId: MAIN }, buildFrom);
    });

    it.each([
      ['relative', { systemId: 'doc.xml' }],
      ['unknown', {}],
    ])('is the one it has in the result of a document whose URI is %s', (_kind, identifiers) => {
      const include = '<xi:include href="file:///doc/part.xml"/>';
      const fallback =
        '<xi:include href="file:///none"><xi:fallback><f/><g xml:base="h/"><i/></g>&e;</xi:fallback></xi:include>';
      const dtd = '<!DOCTYPE r [<!ENTITY e SYSTEM "file:///doc/ent/sub/x.ent">]>';
      const text = `${dtd}<r ${XI}>${include}<w xml:base="in/">${include}${fallback}</w>${fallback}</r>`;
      expectBasesOfResult({ text, ...identifiers }, buildFrom);
    });
  });

  it('is its own document’s in a document of unknown URI', () => {
    const text = `<r ${XI}><xi:include href="file:///doc/part.xml"/></r>`;
    const reader = readerAt(factory(FILES), { text }, 1);
    expect(new DocumentBuilder().parse(reader).documentElement?.baseURI).toBe('file:///doc/part.xml');
  });
});

describe('the base URIs a delegate or a filter that gives other URIs leads to', () => {
  /** The URI a file is published at. */
  const publish = (uri: string | undefined): string => String(uri).replace('file:///', 'https://h/');

  /** A delegate that gives every file the URI it is published at. */
  class RelocatingDelegate extends StreamReaderDelegate {
    override location(): Location {
      const location = super.location();
      return { ...location, systemId: publish(location.systemId) };
    }
  }

  /** A SAX filter that does the same. */
  const RelocatingFilter = createOwnLocatorFilter(XMLFilterImpl, publish);

  const PUBLISHED_FILES: Files = {
    'file:///doc/ent/e.xml': `<s ${XI}><xi:include href="sub/p.xml"/><k/></s>`,
    'file:///doc/ent/sub/p.xml': '<p><q/></p>',
  };
  const TEXT = '<!DOCTYPE a [<!ENTITY e SYSTEM "ent/e.xml">]><a>&e;<c/></a>';

  /** The base URIs of the elements in trees of each kind: through the delegate, from its SAX events, and through the filter. */
  function basesFrom(published: XMLInputFactory, newReader: () => StreamReader): string[][] {
    const builders = [new DocumentBuilder(published), new XdmDocumentBuilder(published)];
    return builders.flatMap((builder) => {
      const treeOf = (reader: StreamReader | StreamReaderDelegate, wrap?: (handler: SAXHandler) => SAXHandler) =>
        buildFromSAX<Document | XdmNode>(published, builder.createSAXHandler(), reader, wrap);
      const trees = [
        builder.parse(new RelocatingDelegate(newReader())),
        treeOf(new RelocatingDelegate(newReader())),
        treeOf(newReader(), (handler) => new RelocatingFilter(handler)),
      ];
      return trees.map((tree) => elementBases(tree));
    });
  }

  it.each([
    [true, 'https://h/doc/ent/sub/p.xml'],
    [false, 'https://h/doc/ent/e.xml'],
  ])('are right for content included in an external entity, with fixupBaseURIs %s', (fixupBaseURIs, included) => {
    const published = factory(PUBLISHED_FILES, { settings: { fixupBaseURIs } });
    const source = { systemId: 'file:///doc/main.xml', text: TEXT };
    const entity = 'https://h/doc/ent/e.xml';
    const expected = ['a https://h/doc/main.xml', `s ${entity}`, `p ${included}`, `q ${included}`, `k ${entity}`];
    for (const bases of basesFrom(published, () => published.createStreamReader(source)))
      expect(bases).toEqual([...expected, 'c https://h/doc/main.xml']);
  });

  it('are right for an element inside an included one the reader stands at', () => {
    const published = factory({ 'file:///doc/sub/p.xml': '<p><q xml:base="deep/"><r/></q></p>' });
    const source = { systemId: MAIN, text: `<a ${XI}><xi:include href="sub/p.xml"/></a>` };
    for (const bases of basesFrom(published, () => readerAt(published, source, 2)))
      expect(bases).toEqual(['q https://h/doc/sub/deep/', 'r https://h/doc/sub/deep/']);
  });

  it('are right for an included element the reader stands at', () => {
    const published = factory({ 'file:///doc/sub/p.xml': '<p><q/></p>' });
    const source = { systemId: 'file:///doc/main.xml', text: `<a ${XI}><xi:include href="sub/p.xml"/></a>` };
    const part = 'https://h/doc/sub/p.xml';
    for (const bases of basesFrom(published, () => readerAt(published, source, 1)))
      expect(bases).toEqual([`p ${part}`, `q ${part}`]);
  });

  it.each([
    ['p.xml', true, 'https://h/doc/p.xml'],
    ['sub/p.xml', true, 'https://h/doc/sub/p.xml'],
    ['p.xml', false, 'https://h/doc/e.xml'],
    ['sub/p.xml', false, 'https://h/doc/e.xml'],
  ])(
    'are right for %s included at the top of an external entity, with fixupBaseURIs %s',
    (href, fixupBaseURIs, part) => {
      const files = { 'file:///doc/e.xml': `<xi:include ${XI} href="${href}"/>`, [`file:///doc/${href}`]: '<p/>' };
      const published = factory(files, { settings: { fixupBaseURIs } });
      const source = { systemId: MAIN, text: '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]><a>&e;<c/></a>' };
      for (const bases of basesFrom(published, () => published.createStreamReader(source)))
        expect(bases).toEqual(['a https://h/doc/main.xml', `p ${part}`, 'c https://h/doc/main.xml']);
    }
  );
});

describe('a reader at a comment that replaces the document element', () => {
  it('cannot be built from, as no element is open', () => {
    const files: Files = { 'file:///doc/part.xml': '<!--c--><p/>' };
    const reader = factory(files).createStreamReader({ text: `<xi:include ${XI} href="part.xml"/>`, systemId: MAIN });
    expect(reader.next()).toBe(EventType.COMMENT);
    expect(() => new DocumentBuilder().parse(reader)).toThrow(IllegalStateError);
  });
});
