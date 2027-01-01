import { DOM_CURSOR_ROUTES, DOM_EVENT_ROUTES, DOM_SAX_ROUTES } from '@test/helpers/trees';
import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { type Document, DocumentBuilder, type Element, type Entity, type Node, type Notation } from '@exemplarjs/dom';
import { SAXParser, XMLFilterImpl } from '@exemplarjs/sax';
import { readerAt, utf8 } from '@exemplarjs/test-support';
import { EventType, type InputOptions, type StreamReader, XMLError } from '@exemplarjs/xml';
import { createFilteredReader } from '@exemplarjs/xml/filters';

/** The children of a DOM node as `type:name:text`. */
function contentOf(node: Node): string[] {
  return Array.from(node.childNodes, (child) => `${child.nodeType}:${child.nodeName}:${child.textContent}`);
}

/** A document's entity of a name. */
function entityOf(document: Document, name: string): Entity {
  return document.doctype?.entities.getNamedItem(name) as Entity;
}

/** The SAX calls a document or a reader gives: tags, text, and entities as `+name` and `-name`. */
function saxCalls(
  files: Files,
  source: string | StreamReader,
  options: InputOptions = {},
  parser = new SAXParser(factory(files, { options }))
): string[] {
  const calls: string[] = [];
  parser.parse(typeof source === 'string' ? { text: source, systemId: MAIN } : source, {
    startElement: (_uri, _localName, qName) => calls.push(`<${qName}>`),
    endElement: (_uri, _localName, qName) => calls.push(`</${qName}>`),
    characters: (text) => calls.push(text),
    startEntity: (name) => calls.push(`+${name}`),
    endEntity: (name) => calls.push(`-${name}`),
  });
  return calls;
}

describe('the entities SAX hears of in what a pointer selects (LexicalHandler)', () => {
  const DTD =
    '<!DOCTYPE d [<!ENTITY i "<b/>t"><!ENTITY o "<x/><o>&i;<s>&i;</s>&i;</o>&i;"><!ENTITY none "">' +
    '<!ENTITY inc "<xi:include href=\'inner.xml\'/>">]>';
  const FILES: Files = {
    'file:///doc/entities.xml': `${DTD}<d ${XI}>&i;<k>&i;&none;</k>&o;&inc;</d>`,
    'file:///doc/inner.xml': '<!DOCTYPE n [<!ENTITY e "<x/><y/>">]><n>&e;</n>',
  };

  /** The SAX calls inside `m`, which holds one xi:include. */
  function callsInM(main: string): string {
    const calls = saxCalls(FILES, main);
    return calls.slice(calls.indexOf('<m>') + 1, calls.indexOf('</m>')).join(' ');
  }

  it.each([
    ['past others', '/1/2', '<k> +i <b> </b> t -i +none -none </k>'],
    ['in an entity', '/1/3', '+o <x> </x> -o'],
    ['in entities within an entity', '/1/4/2/1', '+o +i <b> </b> -i -o'],
    ['holding entities, in an entity', '/1/4/2', '+o <s> +i <b> </b> t -i </s> -o'],
  ])('are those that contain it or are in it, in pairs, for an element %s', (_where, steps, calls) => {
    const include = (href: string): string => `<m><xi:include href="${href}" xpointer="element(${steps})"/></m>after`;
    expect(callsInM(`<r ${XI}>${include('entities.xml')}</r>`)).toBe(calls);
    expect(callsInM(`${DTD}<d ${XI}>&i;<k>&i;&none;</k>&o;${include('')}</d>`)).toBe(calls);
  });

  it('are those around it in each document, for an element of an included document’s own inclusion', () => {
    const main = `<r ${XI}><m><xi:include href="entities.xml" xpointer="element(/1/6/2)"/></m></r>`;
    expect(callsInM(main)).toBe('+inc +e <y> </y> -e -inc');
  });

  it('are those that contain it when a later part of the pointer selects it', () => {
    const main = `<r ${XI}><m><xi:include href="entities.xml" xpointer="element(no)element(/1/3)"/></m></r>`;
    expect(callsInM(main)).toBe('+o <x> </x> -o');
  });
});

describe('the entities SAX hears of in an included document', () => {
  it('include one that holds a fallback in use, before the fallback’s content', () => {
    const dtd = '<!DOCTYPE r [<!ENTITY f "<!--ignored--><xi:fallback><b/>&t;</xi:fallback>"><!ENTITY t "T">]>';
    const main = `${dtd}<r ${XI}><xi:include href="missing.xml">&t;&f;&t;</xi:include></r>`;
    expect(saxCalls({}, main)).toEqual(['<r>', '+f', '<b>', '</b>', '+t', 'T', '-t', '-f', '</r>']);
  });

  it('are those of an element when a parser is given a reader in the middle of it', () => {
    const files: Files = {
      'file:///doc/outer.xml': `<!DOCTYPE o [<!ENTITY o "<b/>">]><o ${XI}>&o;<xi:include href="inner.xml"/><k>&o;</k>&o;</o>`,
      'file:///doc/inner.xml': '<!DOCTYPE i [<!ENTITY i "<c/>">]><i>&i;<d/><e>&i;</e>&i;</i>',
    };
    const text = `<r ${XI}><xi:include href="outer.xml"/></r>`;
    const reader = factory(files).createStreamReader({ text, systemId: MAIN });
    const callsOf = (name: string): string[] => {
      while (reader.next() !== EventType.START_ELEMENT || reader.localName() !== name);
      return saxCalls(files, reader, {}, new SAXParser());
    };
    expect(callsOf('e')).toEqual(['<e>', '+i', '<c>', '</c>', '-i', '</e>']);
    expect(callsOf('k')).toEqual(['<k>', '+o', '<b>', '</b>', '-o', '</k>']);
    const first = readerAt(factory(files), { text, systemId: MAIN }, 3);
    expect(first.localName()).toBe('i');
    expect(saxCalls(files, first, {}, new SAXParser()).filter((call) => /^[+\-]/v.test(call))).toEqual([
      '+i',
      '-i',
      '+i',
      '-i',
      '+i',
      '-i',
    ]);
  });

  it('are around their own text when text is merged, as in the including document (coalescing)', () => {
    const dtd = '<!DOCTYPE r [<!ENTITY e "E">]>';
    const files: Files = { 'file:///doc/entity.xml': `${dtd}<i>p&e;q</i>` };
    const main = `${dtd}<r ${XI}>x&e;y<xi:include href="entity.xml"/></r>`;
    expect(saxCalls(files, main, { coalescing: true })).toEqual([
      '<r>',
      'x',
      '+e',
      'E',
      '-e',
      'y',
      '<i>',
      'p',
      '+e',
      'E',
      '-e',
      'q',
      '</i>',
      '</r>',
    ]);
  });

  it('leave merged text whole for a filter, as in the including document (coalescing)', () => {
    const dtd = '<!DOCTYPE r [<!ENTITY s " ">]>';
    const files: Files = { 'file:///doc/entity.xml': `${dtd}<i>p&s;q</i>` };
    const text = `${dtd}<r ${XI}>x&s;y<xi:include href="entity.xml"/></r>`;
    const reader = createFilteredReader(
      factory(files, { options: { coalescing: true } }).createStreamReader({ text, systemId: MAIN }),
      (r) => r.eventType() !== EventType.CHARACTERS || !r.isWhitespace()
    );
    const seen: string[] = [];
    new SAXParser().parse(reader, { characters: (data) => seen.push(data), startEntity: () => undefined });
    expect(seen).toEqual(['x y', 'p q']);
  });
});

describe('the START_ENTITY and END_ENTITY events in what a pointer selects (reportEntityBoundaries)', () => {
  const DTD =
    '<!DOCTYPE d [<!ENTITY i "<b>&t;</b><c/>"><!ENTITY t "T"><!ENTITY x SYSTEM "x.ent"><!ENTITY f SYSTEM "f.ent">]>';
  const FILES: Files = { 'file:///doc/part.xml': `${DTD}\n<d>\n  &i;<k/>&x;</d>`, 'file:///doc/x.ent': '\n&i;<y/>' };
  const MARKS: Partial<Record<EventType, string>> = {
    [EventType.START_ELEMENT]: '<',
    [EventType.END_ELEMENT]: '/',
    [EventType.START_ENTITY]: '+',
    [EventType.END_ENTITY]: '-',
  };

  /** Each event inside the root `r`, named, with where it is. */
  function eventsIn(content: string, coalescing = false): string[] {
    const options = { reportEntityBoundaries: true, coalescing };
    const reader = factory(FILES, { options }).createStreamReader({
      text: `${DTD}<r ${XI}>${content}</r>`,
      systemId: MAIN,
    });
    const seen: string[] = [];
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
      const { line, column, systemId } = reader.location();
      const label = type === EventType.CHARACTERS ? reader.text() : reader.name();
      seen.push(`${MARKS[type] ?? ''}${label} ${systemId?.slice('file:///doc/'.length)} ${line}:${column}`);
    }
    return seen.slice(seen.findIndex((event) => event.startsWith('<r')) + 1, -1);
  }

  it.each([false, true])('are in pairs: those inside it and those that hold it, with coalescing: %s', (coalescing) => {
    expect(eventsIn('<xi:include href="part.xml" xpointer="element(/1/1)"/>', coalescing)).toEqual([
      '+i part.xml 3:3',
      '<b part.xml 3:3',
      '+t part.xml 3:3',
      'T part.xml 3:3',
      '-t part.xml 3:3',
      '/b part.xml 3:3',
      '-i part.xml 3:3',
    ]);
  });

  it('are at the start of each entity, and at the end of what is selected', () => {
    expect(eventsIn('<xi:include href="part.xml" xpointer="element(/1/5)"/>')).toEqual([
      '+x x.ent 1:1',
      '+i x.ent 2:1',
      '<c x.ent 2:1',
      '/c x.ent 2:1',
      '-i x.ent 2:1',
      '-x x.ent 2:1',
    ]);
  });

  it('leave out the entities before it, in another document and in the document itself', () => {
    expect(eventsIn('<xi:include href="part.xml" xpointer="element(/1/3)"/>')).toEqual([
      '<k part.xml 3:6',
      '/k part.xml 3:6',
    ]);
    const seen = eventsIn('&t;<k/><xi:include xpointer="element(/1/1)"/>').map((event) => event.split(' ')[0]);
    expect(seen).toEqual(['+t', 'T', '-t', '<k', '/k', '<k', '/k']);
  });
});

/** What a document with an entity `co` holds and refers to, the entity's text, and the content it then has. */
const OWN_CONTENT: readonly (readonly [string, string, string, string[]])[] = [
  [
    'an included document’s entity of its name read before it',
    '<xi:include href="i.xml"/>&co;',
    '<b>Main</b>',
    ['1:b:Main'],
  ],
  ['one read inside it', '&co;', '<xi:include href="i.xml" xpointer="element(/1/1)"/><b/>', ['1:n:Other', '1:b:']],
  [
    'a part of it that a pointer selects before it',
    '<xi:include xpointer="element(/1/2)"/>&co;',
    '<a/><b/>',
    ['1:a:', '1:b:'],
  ],
  [
    'a part of it that a pointer selects inside it',
    '&co;',
    '<a/><b/><xi:include xpointer="element(/1/1)"/>',
    ['1:a:', '1:b:', '1:a:'],
  ],
  ['an included document’s entity of its name alone', '<xi:include href="i.xml"/>', '<b>Main</b>', []],
];

/** Builds a document with the entity `co` by a route, and returns the content the entity then has. */
async function contentOfCo(
  buildFrom: (typeof DOM_CURSOR_ROUTES)[number][1],
  content: string,
  entityText: string,
  coalescing: boolean
): Promise<string[]> {
  const files: Files = { 'file:///doc/i.xml': '<!DOCTYPE i [<!ENTITY co "<n>Other</n>">]><i>&co;</i>' };
  const text = `<!DOCTYPE m [<!ENTITY co '${entityText}'>]><m ${XI}>${content}</m>`;
  const inputFactory = factory(files, { options: { reportEntityBoundaries: true, coalescing } });
  return contentOf(entityOf(await buildFrom(inputFactory, { text, systemId: MAIN }), 'co'));
}

describe('the content of a DOM document type’s entities with XInclude (DOM Level 1 Entity)', () => {
  describe.each(DOM_CURSOR_ROUTES)('built from %s', (_route, buildFrom) => {
    it.each(OWN_CONTENT)('is an entity’s own, not %s', async (_what, content, entityText, expected) => {
      for (const coalescing of [false, true])
        expect(await contentOfCo(buildFrom, content, entityText, coalescing)).toEqual(expected);
    });
  });

  it('is not what an included document’s external entity of its name was read as', () => {
    const files: Files = {
      'file:///doc/part.xml': '<!DOCTYPE p [<!ENTITY x SYSTEM "part.ent">]><p>&x;</p>',
      'file:///doc/part.ent': utf8('<?xml version="1.0" encoding="ISO-8859-1"?>part'),
      'file:///doc/x.ent': utf8('<?xml version="1.0" encoding="UTF-8"?><x/>'),
    };
    const text = `<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent">]><r ${XI}><xi:include href="part.xml"/>&x;</r>`;
    const entity = entityOf(new DocumentBuilder(factory(files)).parse({ text, systemId: MAIN }), 'x');
    expect([entity.xmlEncoding, ...contentOf(entity)]).toEqual(['UTF-8', '1:x:']);
  });

  it('is none for a filtered reader, which sees merged text whole', () => {
    const text = `<!DOCTYPE r [<!ENTITY e "E<b/>F">]><r ${XI}>1&e;2</r>`;
    const inputFactory = factory({}, { options: { coalescing: true } });
    const reader = createFilteredReader(inputFactory.createStreamReader({ text, systemId: MAIN }), () => true);
    const document = new DocumentBuilder().parse(reader);
    expect(contentOf(document.documentElement as Element)).toEqual(['3:#text:1E', '1:b:', '3:#text:F2']);
    expect(contentOf(entityOf(document, 'e'))).toEqual([]);
  });
});

describe('the content of entities with XInclude in a tree built from SAX events or event objects (exemplar’s choice)', () => {
  // As without XInclude, where only `parse` and `parseAsync` fill in markup.
  describe.each(DOM_EVENT_ROUTES)('from %s', (_route, buildFrom) => {
    it.each(OWN_CONTENT)('is none for an entity of markup, nor is it %s', async (_what, content, entityText) => {
      for (const coalescing of [false, true])
        expect(await contentOfCo(buildFrom, content, entityText, coalescing)).toEqual([]);
    });
  });
});

describe('the content of an entity of plain text with XInclude', () => {
  it.each([...DOM_CURSOR_ROUTES, ...DOM_EVENT_ROUTES])(
    'is its own, not an included document’s entity of its name, built from %s',
    async (_route, buildFrom) => {
      for (const coalescing of [false, true])
        expect(await contentOfCo(buildFrom, '<xi:include href="i.xml"/>&co;', 'Main', coalescing)).toEqual([
          '3:#text:Main',
        ]);
    }
  );
});

describe('the entities that hold what a pointer selects', () => {
  it.each([...DOM_CURSOR_ROUTES, ...DOM_EVENT_ROUTES])(
    'leave no reference in a DOM tree that replaces references, from %s',
    async (_route, buildFrom) => {
      const text = `<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent">]><r ${XI}>&x;<xi:include xpointer="element(/1/2)"/><c/></r>`;
      const files: Files = { 'file:///doc/x.ent': '<a/><b/>' };
      for (const reportEntityBoundaries of [false, true]) {
        const inputFactory = factory(files, { options: { reportEntityBoundaries } });
        const document = await buildFrom(inputFactory, { text, systemId: MAIN });
        expect(contentOf(document.documentElement as Element)).toEqual(['1:a:', '1:b:', '1:b:', '1:c:']);
      }
    }
  );
});

describe('a DOM reference to an included document’s entity (replaceEntityReferences off)', () => {
  const OPTIONS = { options: { replaceEntityReferences: false } };

  it.each([
    ['used after it', '<!ENTITY e "own<b/>">', '<xi:include href="part.xml"/>&e;', '<i/>', ['3:#text:own', '1:b:']],
    ['it is in', `<!ENTITY e '<w><xi:include href="part.xml"/></w>'><!ENTITY f "&e;">`, '&f;', '<i/>', ['1:w:']],
    ['it is in, empty', `<!ENTITY e '<xi:include href="part.xml"/>'><!ENTITY f "&e;">`, '&f;', '', ['1:p:']],
  ])('is apart from the document’s entity of its name, %s', (_where, declarations, content, theirs, own) => {
    const files: Files = { 'file:///doc/part.xml': `<!DOCTYPE p [<!ENTITY e "${theirs}">]><p>&e;</p>` };
    const text = `<!DOCTYPE r [${declarations}]><r ${XI}>${content}</r>`;
    const document = new DocumentBuilder(factory(files, OPTIONS)).parse({ text, systemId: MAIN });
    for (const copy of [document, document.cloneNode(true)]) {
      const reference = copy.getElementsByTagName('p').item(0)?.firstChild as Node;
      const content = theirs === '' ? [] : ['1:i:'];
      expect([reference.nodeName, reference.baseURI, contentOf(reference)]).toEqual(['e', null, content]);
      expect(contentOf(entityOf(copy, 'e'))).toEqual(own);
    }
  });

  describe('copied', () => {
    /** A document that refers to an included document's entity `e`, which holds another of its own. */
    function includingDocument(): { document: Document; reference: Node } {
      const files: Files = {
        'file:///doc/part.xml': '<!DOCTYPE p [<!ENTITY e "<i>&t;</i>"><!ENTITY t "x">]><p>&e;</p>',
      };
      const text = `<!DOCTYPE r [<!ENTITY e "<b/>">]><r ${XI}><xi:include href="part.xml"/>&e;</r>`;
      const document = new DocumentBuilder(factory(files, OPTIONS)).parse({ text, systemId: MAIN });
      return { document, reference: document.getElementsByTagName('p').item(0)?.firstChild as Node };
    }

    it.each<[string, (nodes: ReturnType<typeof includingDocument>) => Node | null | undefined]>([
      ['by cloneNode', ({ reference }) => reference.cloneNode()],
      ['below an element', ({ reference }) => reference.parentNode?.cloneNode(true).firstChild],
      ['with its document', ({ document }) => document.cloneNode(true).getElementsByTagName('p').item(0)?.firstChild],
      ['by importNode into its own document', ({ document, reference }) => document.importNode(reference)],
      [
        'by adoptNode into its own document',
        ({ document, reference }) => document.adoptNode(reference.parentNode as Element)?.firstChild,
      ],
    ])('keeps its content, %s', (_how, copyOf) => {
      const copy = copyOf(includingDocument()) as Node;
      expect([copy.nodeName, contentOf(copy), contentOf(copy.firstChild as Node)]).toEqual(['e', ['1:i:x'], ['5:t:x']]);
      expect(() => copy.appendChild(copy.firstChild as Node)).toThrow(
        expect.objectContaining({ name: 'NoModificationAllowedError' })
      );
    });

    it('takes the content and base URI of another document’s entity of its name', () => {
      const text = '<!DOCTYPE r [<!ENTITY e "theirs">]><r/>';
      const target = new DocumentBuilder().parse({ text, systemId: 'http://example.com/d.xml' });
      const { document, reference } = includingDocument();
      const imported = target.importNode(reference);
      const adopted = target.adoptNode(document.documentElement as Element) as Element;
      for (const copy of [imported, adopted.getElementsByTagName('p').item(0)?.firstChild as Node])
        expect([contentOf(copy), copy.baseURI]).toEqual([['3:#text:theirs'], 'http://example.com/d.xml']);
    });

    it('leaves a new reference to the document’s own entity', () => {
      const { document } = includingDocument();
      expect(contentOf(document.createEntityReference('e'))).toEqual(['1:b:']);
    });
  });
});

describe('the unparsed entities and notations XInclude brings in (XInclude §4.5.1, §4.5.2)', () => {
  const FILES: Files = {
    'file:///doc/pic.xml':
      '<!DOCTYPE pic [<!NOTATION png SYSTEM "image/png"><!ENTITY logo SYSTEM "logo.png" NDATA png>' +
      '<!ATTLIST pic src ENTITY #REQUIRED>]><pic src="logo"/>',
  };

  /** A document type's name, and the names of its entities and notations. */
  function declarationsOf({ doctype }: Document): unknown[] {
    return [
      doctype?.name,
      Array.from(doctype?.entities ?? [], (entity) => entity.nodeName),
      Array.from(doctype?.notations ?? [], (notation) => notation.nodeName),
    ];
  }

  // Event objects have no event that could hold them.
  it.each([...DOM_CURSOR_ROUTES, ...DOM_SAX_ROUTES])(
    'are in the DOM document type, made if need be, built from %s',
    async (_route, buildFrom) => {
      const declared = async (dtd: string): Promise<unknown[]> => {
        const text = `${dtd}<doc ${XI}><xi:include href="pic.xml"/></doc>`;
        return declarationsOf(await buildFrom(factory(FILES), { text, systemId: MAIN }));
      };
      expect(await declared('')).toEqual(['doc', ['logo'], ['png']]);
      const own = '<!NOTATION png SYSTEM "image/png"><!ENTITY logo SYSTEM "logo.png" NDATA png>';
      expect(await declared(`<!DOCTYPE doc [${own}]>`)).toEqual(['doc', ['logo'], ['png']]);
      expect(await declared('<!DOCTYPE doc [<!NOTATION own SYSTEM "own"><!ENTITY t "x">]>')).toEqual([
        'doc',
        ['t', 'logo'],
        ['own', 'png'],
      ]);
    }
  );

  it.each([...DOM_CURSOR_ROUTES, ...DOM_SAX_ROUTES])(
    'are read-only, with null for an identifier they lack, in a document type before the document element, from %s',
    async (_route, buildFrom) => {
      const files: Files = {
        'file:///doc/pic.xml':
          '<!DOCTYPE pic [<!NOTATION gif PUBLIC "-//gif"><!ENTITY logo SYSTEM "http://example.com/logo.gif" NDATA gif>' +
          '<!NOTATION png SYSTEM "http://example.com/png"><!ENTITY icon SYSTEM "http://example.com/icon.png" NDATA png>' +
          '<!ATTLIST pic src ENTITIES #REQUIRED>]><pic src="logo icon"/>',
      };
      const text = `<!--c--><doc ${XI}><xi:include href="pic.xml"/></doc>`;
      const document = await buildFrom(factory(files), { text, systemId: MAIN });
      expect(Array.from(document.childNodes, (node) => node.nodeName)).toEqual(['#comment', 'doc', 'doc']);
      expect(document.childNodes.item(1)).toBe(document.doctype);
      const notations = Array.from(document.doctype?.notations ?? [], (node) => node as Notation);
      expect(notations.map(({ nodeName, publicId, systemId }) => [nodeName, publicId, systemId])).toEqual([
        ['gif', '-//gif', null],
        ['png', null, 'http://example.com/png'],
      ]);
      const entity = entityOf(document, 'logo');
      expect([entity.publicId, entity.systemId, entity.notationName]).toEqual([
        null,
        'http://example.com/logo.gif',
        'gif',
      ]);
      expect(() => entity.appendChild(document.createTextNode('t'))).toThrow(
        expect.objectContaining({ name: 'NoModificationAllowedError' })
      );
    }
  );

  it('are not in the next document when a handler builds one after a parse that failed', () => {
    const inputFactory = factory(FILES);
    const handler = new DocumentBuilder(inputFactory).createSAXHandler();
    const parser = new SAXParser(inputFactory);
    const text = `<doc ${XI}><xi:include href="pic.xml"/></wrong>`;
    expect(() => parser.parse({ text, systemId: MAIN }, handler)).toThrow(XMLError);
    parser.parse({ text: '<doc/>', systemId: MAIN }, handler);
    expect(handler.document.doctype).toBeNull();
  });

  it('are all there are when a SAX filter leaves out the document’s own DOCTYPE', () => {
    class DropDoctype extends XMLFilterImpl {
      override startDTD(): void {
        // Passes nothing on.
      }
      override endDTD(): void {
        // Passes nothing on.
      }
    }
    const dtd = '<!DOCTYPE doc [<!NOTATION own SYSTEM "own"><!ENTITY u SYSTEM "u.gif" NDATA own>]>';
    const inputFactory = factory(FILES);
    const handler = new DocumentBuilder(inputFactory).createSAXHandler();
    const text = `${dtd}<doc ${XI}><xi:include href="pic.xml"/></doc>`;
    new SAXParser(inputFactory).parse({ text, systemId: MAIN }, new DropDoctype(handler));
    expect(declarationsOf(handler.document).slice(1)).toEqual([['logo'], ['png']]);
  });
});
