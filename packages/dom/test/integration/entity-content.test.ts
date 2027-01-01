import { build, children, domException, serialize } from '@test/helpers/dom';
import { buildFromSAX, CURSOR_ROUTES, EVENT_ROUTES, SAX_ROUTES } from '@test/helpers/routes';
import { resolver } from '@test/helpers/stubs';
import { describe, expect, it } from 'vitest';
import { AttributesImpl, type SAXHandler, SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { type InputOptions, XMLInputFactory } from '@exemplarjs/xml';
import { createFilteredReader, StreamReaderDelegate } from '@exemplarjs/xml/filters';
import { type Document, DocumentBuilder, type Element, type Entity, type Node, type Notation } from '@/index';

const DTD = `<!DOCTYPE r [<!ENTITY t "text"><!ENTITY m "<b>m&t;</b>tail"><!ENTITY o "x&m;&t;<!--c-->"><!ENTITY e "">
  <!ENTITY never "<z/>"><!ENTITY attribute "a&t;"><!ENTITY x SYSTEM "x.xml">]>`;

const EXTERNAL: InputOptions = {
  accessExternalEntities: 'all',
  entityResolver: { resolveEntity: () => ({ systemId: 'file:///ext/x.xml', text: '<x>&m;</x>end' }) },
};

/** The content of each entity that has any, as `name: children`. */
function entityContent(document: Document): string[] {
  return [...(document.doctype?.entities ?? [])]
    .filter((entity) => entity.hasChildNodes())
    .map((entity) => `${entity.nodeName}: ${children(entity).join(' ')}`);
}

/** The content of the document element, whose text an entity does not split. */
function rootContent(document: Document): string[] {
  return children(document.documentElement as Element);
}

/** The document's entity of a name. */
function entityOf(document: Document, name: string): Entity {
  return document.doctype?.entities.getNamedItem(name) as Entity;
}

/** An entity that is only text, whose declaration alone gives its content. */
const TEXT = 't: 3:#text:text';
const MARKUP = 'm: 1:b:mtext 3:#text:tail';

/** What a root holds and refers to, the content the entities then have, and the content of the root. */
const CASES: readonly (readonly [string, string, string[], string[]])[] = [
  ['none', '1', [TEXT], ['3:#text:1']],
  ['text', '1&t;2', [TEXT], ['3:#text:1text2']],
  [
    'markup and text, twice',
    '1&m;2&m;3',
    [TEXT, MARKUP],
    ['3:#text:1', '1:b:mtext', '3:#text:tail2', '1:b:mtext', '3:#text:tail3'],
  ],
  [
    'other entities',
    '1&o;2',
    [TEXT, MARKUP, 'o: 3:#text:x 1:b:mtext 3:#text:tailtext 8:#comment:c'],
    ['3:#text:1x', '1:b:mtext', '3:#text:tailtext', '8:#comment:c', '3:#text:2'],
  ],
  ['nothing', '1&e;2', [TEXT], ['3:#text:12']],
  [
    'an external entity',
    '1&x;2',
    [TEXT, MARKUP, 'x: 1:x:mtexttail 3:#text:end'],
    ['3:#text:1', '1:x:mtexttail', '3:#text:end2'],
  ],
];

describe('the content of a document type’s entities (DOM Level 1 Entity)', () => {
  describe.each(CURSOR_ROUTES.filter(([route]) => route !== 'a delegate'))('built from %s', (_route, buildFrom) => {
    it.each(CASES)(
      'is the entity’s own, whatever text is merged around it: %s',
      async (_what, content, filled, root) => {
        for (const coalescing of [false, true]) {
          for (const reportEntityBoundaries of [false, true]) {
            const document = await buildFrom(`${DTD}<r>${content}</r>`, {
              ...EXTERNAL,
              coalescing,
              reportEntityBoundaries,
            });
            expect([entityContent(document), rootContent(document)]).toEqual([filled, root]);
          }
        }
      }
    );
  });

  describe.each(CURSOR_ROUTES)('built from %s', (_route, buildFrom) => {
    it('is none for an entity of markup or other entities that is referred to in an attribute alone, or never', async () => {
      expect(entityContent(await buildFrom(`${DTD}<r a="&attribute;"/>`))).toEqual([TEXT]);
    });

    it('is a read-only copy of the first expansion, which a new reference copies', async () => {
      const document = await buildFrom(`${DTD}<r xmlns="urn:first">1&m;<k xmlns="urn:second">&m;</k></r>`);
      for (const node of [entityOf(document, 'm'), document.createEntityReference('m')]) {
        expect(children(node)).toEqual(['1:b:mtext', '3:#text:tail']);
        expect(node.firstChild?.namespaceURI).toBe('urn:first');
        expect(() => node.firstChild?.appendChild(document.createTextNode('t'))).toThrow(
          domException('NoModificationAllowedError')
        );
      }
    });
  });

  it('is left out when a delegate sees text that coalescing merged across the entity', () => {
    class BracketedText extends StreamReaderDelegate {
      override text(): string {
        return `[${super.text()}]`;
      }
    }
    const factory = new XMLInputFactory({ coalescing: true });
    const reader = factory.createStreamReader('<!DOCTYPE a [<!ENTITY e "E"><!ENTITY f "F<b/>">]><a>x&e;y&f;</a>');
    const document = new DocumentBuilder().parse(new BracketedText(reader));
    expect(serialize(document.documentElement as Element)).toBe('<a>[xEyF]<b/></a>');
    expect(entityOf(document, 'f').hasChildNodes()).toBe(false);
  });

  it('is never what is around the entity, behind a delegate or a filter, with coalescing or not', () => {
    const xml = `${DTD}<r>1&m;2&t;3&x;4</r>`;
    for (const coalescing of [false, true]) {
      const factory = new XMLInputFactory({ ...EXTERNAL, coalescing });
      const own = entityContent(new DocumentBuilder(factory).parse(xml));
      for (const reader of [
        new StreamReaderDelegate(factory.createStreamReader(xml)),
        createFilteredReader(factory.createStreamReader(xml), () => true),
      ]) {
        const document = new DocumentBuilder(factory).parse(reader);
        expect(own).toEqual(expect.arrayContaining(entityContent(document)));
        expect(rootContent(document)).toEqual([
          '3:#text:1',
          '1:b:mtext',
          '3:#text:tail2text3',
          '1:x:mtexttail',
          '3:#text:end4',
        ]);
      }
    }
  });
});

// DOM Level 3 has an entity hold what its text stands for when that is known. Only `parse` and `parseAsync` do so for
// markup and external entities; a tree built from events holds no more than the declarations say as plain text.
describe('the content of entities in a tree built from SAX events or event objects (exemplar’s choice)', () => {
  describe.each([...SAX_ROUTES, ...EVENT_ROUTES])('from %s', (_route, buildFrom) => {
    it.each(CASES)(
      'is that of plain text alone, and the root’s is the same as from the source: %s',
      async (_what, content, _filled, root) => {
        for (const coalescing of [false, true]) {
          for (const reportEntityBoundaries of [false, true]) {
            const options = { ...EXTERNAL, coalescing, reportEntityBoundaries };
            const document = await buildFrom(`${DTD}<r>${content}</r>`, options);
            expect([entityContent(document), rootContent(document)]).toEqual([[TEXT], root]);
          }
        }
      }
    );

    it('is what a new reference copies: text, or nothing for an entity of markup', async () => {
      const document = await buildFrom(`${DTD}<r>&t;&m;</r>`);
      const root = document.documentElement as Element;
      const [text, markup] = ['t', 'm'].map((name) => root.appendChild(document.createEntityReference(name)));
      expect([text, markup].map((reference) => children(reference as Node))).toEqual([['3:#text:text'], []]);
      expect(serialize(root)).toBe('<r>text<b>mtext</b>tail&t;&m;</r>');
    });
  });

  it('is the same, as the root’s is, when a filter drops the ends of entities', () => {
    class DropEntityEnds extends XMLFilterImpl {
      override endEntity(): void {
        // Passes nothing on.
      }
    }
    const document = buildFromSAX(
      `${DTD}<r>1<a>&o;2</a>&m;3</r>`,
      {},
      { wrap: (handler) => new DropEntityEnds(handler) }
    );
    expect(serialize(document.documentElement as Element)).toBe(
      '<r>1<a>x<b>mtext</b>tailtext<!--c-->2</a><b>mtext</b>tail3</r>'
    );
    expect(entityContent(document)).toEqual([TEXT]);
  });

  it('is the same, as the root’s is, when the text is merged across entities, as a delegate sees it', () => {
    for (const coalescing of [false, true]) {
      const factory = new XMLInputFactory({ ...EXTERNAL, coalescing });
      const handler = new DocumentBuilder(factory).createSAXHandler();
      const reader = factory.createStreamReader(`${DTD}<r>1&m;2&t;3&x;4</r>`);
      new SAXParser().parse(new StreamReaderDelegate(reader), handler);
      expect(entityContent(handler.document)).toEqual([TEXT]);
      expect(rootContent(handler.document)).toEqual([
        '3:#text:1',
        '1:b:mtext',
        '3:#text:tail2text3',
        '1:x:mtexttail',
        '3:#text:end4',
      ]);
    }
  });

  it('is unchanged by entities outside the root, undeclared ones, and ends that match no start', () => {
    const builderHandler = new DocumentBuilder().createSAXHandler();
    const handler: SAXHandler = builderHandler;
    handler.startDocument?.();
    handler.startDTD?.('a', undefined, undefined);
    handler.internalEntityDecl?.('e', '<b/>');
    handler.endDTD?.();
    handler.startEntity?.('e');
    handler.endEntity?.('e');
    handler.startElement?.('', 'a', 'a', new AttributesImpl());
    handler.endEntity?.('e');
    handler.startEntity?.('undeclared');
    handler.characters?.('x');
    handler.endEntity?.('undeclared');
    handler.startEntity?.('e');
    handler.endEntity?.('other');
    handler.endElement?.('', 'a', 'a');
    handler.endDocument?.();
    const { document } = builderHandler;
    expect(serialize(document.documentElement as Element)).toBe('<a>x</a>');
    expect([document.childNodes.length, entityContent(document)]).toEqual([2, []]);
  });

  it('is that of each document, when one handler builds several', () => {
    const handler = new DocumentBuilder().createSAXHandler();
    new SAXParser().parse(`${DTD}<r>&t;</r>`, handler);
    const first = handler.document;
    new SAXParser().parse('<!DOCTYPE r [<!ENTITY t "other">]><r>&t;</r>', handler);
    expect([first, handler.document].map((document) => entityContent(document))).toEqual([
      [TEXT],
      ['t: 3:#text:other'],
    ]);
  });
});

describe('a copy of an entity, a notation or an ID attribute', () => {
  const DOCUMENT = build(
    { systemId: 'http://example.com/d.xml', text: '<!DOCTYPE r SYSTEM "r.dtd"><r i="k">&e;</r>' },
    {
      entityResolver: resolver(
        {
          'r.dtd': '<!ENTITY e SYSTEM "e.xml"><!NOTATION n SYSTEM "n.sys"><!ATTLIST r i ID #IMPLIED>',
          'e.xml': '<?xml version="1.0" encoding="UTF-8"?>x',
        },
        'http://example.com/ext/'
      ),
      accessExternalDTD: 'all',
      accessExternalEntities: 'all',
    }
  );

  /** An entity's base URI, encodings and version. */
  const described = (node: Node): unknown[] => {
    const entity = node as Entity;
    return [entity.baseURI, entity.inputEncoding, entity.xmlEncoding, entity.xmlVersion];
  };

  it('keeps an entity’s base URI, encodings and version when cloned, and is read-only without them when imported (DOM Level 3 importNode)', () => {
    const entity = entityOf(DOCUMENT, 'e');
    for (const copy of [entity, entity.cloneNode(), entityOf(DOCUMENT.cloneNode(true), 'e')])
      expect(described(copy)).toEqual(['http://example.com/ext/r.dtd', 'UTF-8', 'UTF-8', '1.0']);
    const imported = build('<r/>').importNode(entity, true);
    expect(described(imported)).toEqual([null, null, null, null]);
    expect(children(imported)).toEqual(['3:#text:x']);
    expect(() => imported.appendChild((imported.ownerDocument as Document).createTextNode('t'))).toThrow(
      expect.objectContaining({ name: 'NoModificationAllowedError' })
    );
  });

  it('keeps a notation’s base URI when cloned, and not when imported (DOM Level 3 importNode)', () => {
    const notation = DOCUMENT.doctype?.notations.item(0) as Notation;
    for (const copy of [notation, notation.cloneNode(), DOCUMENT.cloneNode(true).doctype?.notations.item(0)])
      expect(copy?.baseURI).toBe('http://example.com/ext/r.dtd');
    expect(build('<r/>').importNode(notation, true).baseURI).toBeNull();
  });

  it('takes its new document’s base URI as an imported notation (exemplar’s choice)', () => {
    const target = build({ systemId: 'http://example.com/target.xml', text: '<r/>' });
    const notation = DOCUMENT.doctype?.notations.item(0) as Notation;
    expect(target.importNode(notation, true).baseURI).toBe('http://example.com/target.xml');
  });

  it('keeps an attribute an ID when cloned', () => {
    const attribute = DOCUMENT.documentElement?.getAttributeNode('i');
    expect([attribute?.isId, attribute?.cloneNode().isId]).toEqual([true, true]);
  });
});
