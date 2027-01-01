import { buildFromSAX, elementBases, ROUTES, textOf } from '@test/helpers/trees';
import { events, eventsAsync, factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { canonicalize } from '@exemplarjs/canonical';
import { DocumentBuilder, type Element } from '@exemplarjs/dom';
import { type SAXHandler, SAXParser } from '@exemplarjs/sax';
import { streamOf, utf8 } from '@exemplarjs/test-support';
import type { EntityResolver, InputOptions } from '@exemplarjs/xml';

/** A guide whose DTD, chapters, sections and notices are files of their own, in folders of their own. */
const FILES: Files = {
  'file:///doc/dtd/guide.dtd':
    '<!ENTITY % notices SYSTEM "notices/notices.ent">%notices;<!ENTITY product "overridden">' +
    '<!ENTITY intro SYSTEM "../chapters/intro.ent"><!NOTATION png SYSTEM "image/png">' +
    '<!ENTITY logo SYSTEM "../images/logo.png" NDATA png>' +
    '<!ELEMENT image EMPTY><!ATTLIST image src ENTITY #REQUIRED scale CDATA "100">',
  'file:///doc/dtd/notices/notices.ent': '<!ENTITY legal SYSTEM "legal.ent">',
  'file:///doc/dtd/notices/legal.ent': utf8(
    '<?xml version="1.0" encoding="UTF-8"?><notice>&product; is free<xi:include href="year.txt" parse="text"/></notice>'
  ),
  'file:///doc/dtd/notices/year.txt': ' since 2026',
  'file:///doc/chapters/intro.ent':
    '<chapter><title>About &product;</title><xi:include href="setup/setup.xml"/><image src="logo"/></chapter>&legal;',
  'file:///doc/chapters/setup/setup.xml':
    `<!DOCTYPE section [<!ENTITY product "Setup"><!ENTITY steps SYSTEM "steps.ent">]>` +
    `<section ${XI} xml:lang="en" xml:base="parts/"><p>&product;: <![CDATA[a < b]]></p>&steps;` +
    '<xi:include href="tips.xml"/></section>',
  'file:///doc/chapters/setup/steps.ent': '<step>Run &product;</step><xi:include xpointer="element(/1/1)"/>',
  'file:///doc/chapters/setup/parts/tips.xml': '<tip/>',
  'file:///doc/extra/terms.xml':
    '<!DOCTYPE terms [<!ENTITY t "<term>&product;</term>"><!ENTITY product "T">]><terms>&t;&t;</terms>',
};

const TEXT =
  `<!DOCTYPE guide SYSTEM "dtd/guide.dtd" [<!ENTITY product "Exemplar">]><guide ${XI} xml:lang="en">` +
  '&intro;<xi:include href="extra/terms.xml" xpointer="element(/1/2)"/>' +
  '<xi:include href="missing.xml" xml:base="draft/"><xi:fallback>To &product; users: <note/>&legal;</xi:fallback></xi:include>' +
  '<xi:include xpointer="element(/1/1/1)"/></guide>';

const SOURCE = { text: TEXT, systemId: MAIN };

const NOTICE_TEXT = 'Exemplar is free since 2026';
const SETUP = 'file:///doc/chapters/setup';
const LEGAL = 'file:///doc/dtd/notices/legal.ent';

const GUIDE_TEXT = `About ExemplarSetup: a < bRun SetupSetup: a < b${NOTICE_TEXT}TTo Exemplar users: ${NOTICE_TEXT}About Exemplar`;

const BASES = [
  `guide ${MAIN}`,
  'chapter file:///doc/chapters/intro.ent',
  'title file:///doc/chapters/intro.ent',
  `section ${SETUP}/parts/`,
  `p ${SETUP}/parts/`,
  `step ${SETUP}/steps.ent`,
  `p ${SETUP}/parts/`,
  `tip ${SETUP}/parts/tips.xml`,
  'image file:///doc/chapters/intro.ent',
  `notice ${LEGAL}`,
  'term file:///doc/extra/terms.xml',
  'note file:///doc/draft/',
  `notice ${LEGAL}`,
  'title file:///doc/chapters/intro.ent',
];

const OPTIONS: InputOptions = { accessExternalDTD: 'all' };

describe('a modular document of entities, a DTD and inclusions in folders of their own', () => {
  it.each(ROUTES)('has the same text and base URIs in a tree, whatever the options: %s', async (_route, buildFrom) => {
    for (const coalescing of [false, true])
      for (const reportEntityBoundaries of [false, true]) {
        const options = { ...OPTIONS, coalescing, reportEntityBoundaries };
        const tree = await buildFrom(factory(FILES, { options }), SOURCE);
        expect([textOf(tree), elementBases(tree)]).toEqual([GUIDE_TEXT, BASES]);
      }
  });

  it('is the same document once it is written out and read again, and when it arrives in pieces', async () => {
    // A reference into the document has it read a second time, which its stream cannot be.
    const files: Files = { ...FILES, [MAIN]: TEXT };
    const inPieces: EntityResolver = {
      resolveEntity: async ({ systemId = '', baseURI }) => {
        const uri = new URL(systemId, baseURI).href;
        const file = files[uri] as string | Uint8Array | undefined;
        if (file === undefined) return undefined;
        return { systemId: uri, stream: streamOf(typeof file === 'string' ? utf8(file) : file, 1) };
      },
    };
    const written = events(factory(FILES, { options: OPTIONS }).createStreamReader(SOURCE));
    for (const coalescing of [false, true]) {
      const options = { ...OPTIONS, coalescing };
      const whole = factory(FILES, { options }).createStreamReader(SOURCE);
      expect(canonicalize(whole)).toBe(canonicalize(written));
      const reader = factory(FILES, { options: { ...options, entityResolver: inPieces } }).createAsyncStreamReader({
        stream: streamOf(utf8(TEXT), 1),
        systemId: MAIN,
      });
      expect(canonicalize(await eventsAsync(reader))).toBe(canonicalize(written));
    }
  });

  it('tells SAX of each entity around what it holds, with the text merged or not', () => {
    for (const coalescing of [false, true]) {
      const open: string[] = [];
      const seen: string[] = [];
      const handler: SAXHandler = {
        startDTD: () => open.push('DTD'),
        endDTD: () => open.pop(),
        startEntity: (name) => open.push(name),
        endEntity: (name) => expect(open.pop()).toBe(name),
        startElement: (_uri, _localName, qName) => seen.push([...open, qName].join('/')),
      };
      new SAXParser(factory(FILES, { options: { ...OPTIONS, coalescing } })).parse(SOURCE, handler);
      expect(seen).toEqual([
        'guide',
        'intro/chapter',
        'intro/title',
        'intro/section',
        'intro/p',
        'intro/steps/step',
        'intro/steps/p',
        'intro/tip',
        'intro/image',
        'intro/legal/notice',
        't/term',
        'note',
        'legal/notice',
        'intro/title',
      ]);
      expect(open).toEqual([]);
    }
  });

  it('has the declarations of its DTD in a DOM tree, from the source and from SAX events', () => {
    const inputFactory = factory(FILES, { options: OPTIONS });
    const builder = new DocumentBuilder(inputFactory);
    for (const document of [builder.parse(SOURCE), buildFromSAX(inputFactory, builder.createSAXHandler(), SOURCE)]) {
      const { doctype } = document;
      expect(Array.from(doctype?.entities ?? [], (entity) => entity.nodeName).toSorted()).toEqual([
        'intro',
        'legal',
        'logo',
        'product',
      ]);
      const scale = (document.getElementsByTagName('image').item(0) as Element).getAttributeNode('scale');
      expect([scale?.value, scale?.specified, scale?.schemaTypeInfo.typeName]).toEqual(['100', false, 'CDATA']);
    }
  });
});
