import { reader } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { EventType, type InputOptions, ResolutionError, type StreamReader, XMLInputFactory } from '@/index';
import { accessRefusedError, SET_ENTITY_LISTENER } from '@/internal';

/** Options that read external general entities from a map of system id to text or bytes. */
function withFiles(files: Record<string, string | Uint8Array>): InputOptions {
  return {
    accessExternalEntities: 'all',
    entityResolver: {
      resolveEntity: ({ systemId = '' }) => {
        const content = files[systemId];
        if (content === undefined) return undefined;
        return typeof content === 'string'
          ? { systemId: `urn:${systemId}`, text: content }
          : { systemId: `urn:${systemId}`, bytes: content };
      },
    },
  };
}

/** Reads to the first event of a type. */
function readerAt(xml: string, type: EventType, options: InputOptions = {}): StreamReader {
  const r = reader(xml, options);
  while (r.next() !== type);
  return r;
}

/** The events of a document, as type and name or text, after the DTD. */
function eventsOf(xml: string, options: InputOptions = {}): string[] {
  const r = reader(xml, options);
  const out: string[] = [];
  for (let e = r.next(); e !== EventType.END_DOCUMENT; e = r.next()) {
    if (e === EventType.DTD) continue;
    const textual = e === EventType.CHARACTERS || e === EventType.SPACE;
    out.push(`${e} ${textual ? r.text() : r.name()}`);
  }
  return out;
}

const DOCTYPE = '<!DOCTYPE a [<!ENTITY t "text"><!ENTITY m "<b/>"><!ENTITY x SYSTEM "x.xml">]>';

describe('ENTITY_REFERENCE events (StAX IS_REPLACING_ENTITY_REFERENCES)', () => {
  it('give the entity name and its replacement text when expansion is off', () => {
    const r = readerAt(`${DOCTYPE}<a>&t;</a>`, EventType.ENTITY_REFERENCE, { replaceEntityReferences: false });
    expect([r.name(), r.localName(), r.prefix(), r.text(), r.namespaceURI()]).toEqual(['t', 't', '', 'text', '']);
  });

  it('give an external entity an empty replacement text when expansion is off', () => {
    const r = readerAt(`${DOCTYPE}<a>&x;</a>`, EventType.ENTITY_REFERENCE, {
      ...withFiles({ 'x.xml': '<b/>' }),
      replaceEntityReferences: false,
    });
    expect([r.name(), r.text()]).toEqual(['x', '']);
  });

  it('report every reference, markup or not, when expansion is off', () => {
    expect(eventsOf(`${DOCTYPE}<a>&t;&m;&amp;</a>`, { replaceEntityReferences: false })).toEqual([
      '1 a',
      '9 t',
      '9 m',
      '4 &',
      '2 a',
    ]);
  });

  it('report an external entity as skipped when supportExternalEntities is off', () => {
    const options = { ...withFiles({ 'x.xml': '<b/>' }), supportExternalEntities: false };
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, options)).toEqual(['1 a', '9 x', '2 a']);
  });

  it('report an external entity as skipped when a resolver refuses it for the access list (§4.4.3)', () => {
    const codes: string[] = [];
    const options: InputOptions = {
      entityResolver: {
        resolveEntity: (request) => {
          throw accessRefusedError(`http://example.org/${request.systemId ?? ''}`);
        },
      },
      errorHandler: { error: (e) => void codes.push(e.code) },
    };
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, options)).toEqual(['1 a', '9 x', '2 a']);
    expect(codes).toEqual(['ACCESS_REFUSED']);
  });

  it('expand an external entity a resolver supplies whatever the access list says', () => {
    const options = { ...withFiles({ 'x.xml': '<b/>' }), accessExternalEntities: [] };
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, options)).toEqual(['1 a', '1 b', '2 b', '2 a']);
  });

  it('report an external entity as skipped when no resolver supplies it', () => {
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, withFiles({}))).toEqual(['1 a', '9 x', '2 a']);
  });

  it('give a skipped entity the location of its reference', () => {
    expect(readerAt(`${DOCTYPE}\n<a>\n &x;</a>`, EventType.ENTITY_REFERENCE).location()).toMatchObject({
      line: 3,
      column: 2,
    });
  });
});

describe('expanding entities in content (§4.4.2)', () => {
  it('reports a text-only entity as one CHARACTERS event', () => {
    expect(eventsOf(`${DOCTYPE}<a>x&t;y</a>`)).toEqual(['1 a', '4 x', '4 text', '4 y', '2 a']);
  });

  it('reports nothing for an empty entity', () => {
    expect(eventsOf('<!DOCTYPE a [<!ENTITY n "">]><a>&n;</a>')).toEqual(['1 a', '2 a']);
  });

  it('reports an entity holding markup as the events of its replacement text', () => {
    expect(eventsOf(`${DOCTYPE}<a>&m;&m;</a>`)).toEqual(['1 a', '1 b', '2 b', '1 b', '2 b', '2 a']);
  });

  it('reads an external parsed entity a resolver supplies, after its text declaration (§4.3.2)', () => {
    const options = withFiles({ 'x.xml': '<?xml version="1.0" encoding="UTF-8"?>text\r\n<b/>' });
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, options)).toEqual(['1 a', '4 text\n', '1 b', '2 b', '2 a']);
  });

  it('reads an external entity referred to from an internal one', () => {
    const xml = '<!DOCTYPE a [<!ENTITY i "[&x;]"><!ENTITY x SYSTEM "x.xml">]><a>&i;</a>';
    expect(eventsOf(xml, withFiles({ 'x.xml': '<b/>' }))).toEqual(['1 a', '4 [', '1 b', '2 b', '4 ]', '2 a']);
  });

  it('rejects an external entity that holds a character XML 1.0 does not allow (§2.2)', () => {
    expect(() => eventsOf(`${DOCTYPE}<a>&x;</a>`, withFiles({ 'x.xml': 'a\u0001b' }))).toThrow(
      expect.objectContaining({ code: 'WF_INVALID_CHARACTER', systemId: 'urn:x.xml', entities: ['x'] })
    );
  });

  it('rejects an XML 1.1 external entity in an XML 1.0 document (§4.3.4)', () => {
    const options = withFiles({ 'x.xml': '<?xml version="1.1" encoding="UTF-8"?><b/>' });
    expect(() => eventsOf(`${DOCTYPE}<a>&x;</a>`, options)).toThrow(
      expect.objectContaining({ code: 'WF_ENTITY_VERSION', systemId: 'urn:x.xml', line: 1, column: 1 })
    );
  });

  it('rejects an external entity whose text declaration contradicts its byte-order mark (§4.3.3)', () => {
    const bytes = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode('<?xml encoding="ISO-8859-1"?><b/>')]);
    expect(() => eventsOf(`${DOCTYPE}<a>&x;</a>`, withFiles({ 'x.xml': bytes }))).toThrow(
      expect.objectContaining({ code: 'ENCODING_MISMATCH', systemId: 'urn:x.xml' })
    );
  });

  it('fails at the reference when the resolver throws a ResolutionError', () => {
    const options: InputOptions = {
      accessExternalEntities: 'all',
      entityResolver: {
        resolveEntity: () => {
          throw new ResolutionError('RESOLVER_FAILED', 'refused');
        },
      },
    };
    expect(() => eventsOf(`${DOCTYPE}\n<a> &x;</a>`, options)).toThrow(
      expect.objectContaining({ code: 'RESOLVER_FAILED', line: 2, column: 5 })
    );
  });

  it.each([
    [
      'an unparsed entity (WFC: Parsed Entity)',
      '<!NOTATION n SYSTEM "n"><!ENTITY e SYSTEM "e" NDATA n>',
      'WF_UNPARSED_ENTITY',
    ],
    [
      'an entity that refers to itself (WFC: No Recursion)',
      '<!ENTITY e "&f;"><!ENTITY f "&e;">',
      'WF_RECURSIVE_ENTITY',
    ],
    ['an entity of text that holds ]]> (§2.4)', '<!ENTITY e "x]]>y">', 'WF_CDATA_END_IN_TEXT'],
  ])('rejects a reference to %s', (_what, declarations, code) => {
    expect(() => eventsOf(`<!DOCTYPE a [${declarations}]><a>&e;</a>`)).toThrow(expect.objectContaining({ code }));
  });

  it('rejects a reference outside the root element (§2.1, §3)', () => {
    expect(() => eventsOf(`${DOCTYPE}<a/>&t;`)).toThrow(expect.objectContaining({ code: 'WF_CONTENT_OUTSIDE_ROOT' }));
  });

  it('rejects an entity name with a colon when namespace-aware (Namespaces §7)', () => {
    const xml = '<!DOCTYPE a [<!ENTITY a:b "x">]><a>&a:b;</a>';
    expect(() => eventsOf(xml, { namespaceAware: false })).not.toThrow();
    expect(() => eventsOf('<a>&a:b;</a>')).toThrow(expect.objectContaining({ code: 'NS_COLON', column: 5 }));
  });
});

describe('entity boundaries (reportEntityBoundaries, SAX LexicalHandler)', () => {
  it('give name() the entity name at START_ENTITY and END_ENTITY', () => {
    const r = reader(`${DOCTYPE}<a>&m;</a>`, { reportEntityBoundaries: true });
    const out: string[] = [];
    for (let e = r.next(); e !== EventType.END_DOCUMENT; e = r.next()) {
      if (e === EventType.START_ENTITY || e === EventType.END_ENTITY) out.push(`${e} ${r.name()} ${r.localName()}`);
    }
    expect(out).toEqual(['258 m m', '259 m m']);
  });

  it('report a skipped entity without boundaries', () => {
    expect(eventsOf(`${DOCTYPE}<a>&x;</a>`, { reportEntityBoundaries: true })).toEqual(['1 a', '9 x', '2 a']);
  });
});

describe('the entity listener hook', () => {
  it('is notified where each expansion starts and ends, and how an external entity was read', () => {
    const options = withFiles({ 'x.xml': '<?xml version="1.0" encoding="UTF-8"?><b/>' });
    const xml = `${DOCTYPE}<a>&x;&t;&m;<?p?>&amp;</a>`;
    const r = new XMLInputFactory(options).createStreamReader(xml);
    const calls: string[] = [];
    r[SET_ENTITY_LISTENER]({
      startEntity: (name) => calls.push(`start ${name}`),
      endEntity: (name) => calls.push(`end ${name}`),
      externalEntity: (name, input, declared, version) => calls.push(`read ${name} ${input} ${declared} ${version}`),
    });
    for (let e = r.next(); e !== EventType.END_DOCUMENT; e = r.next()) calls.push(String(e));
    expect(calls).toEqual([
      '11',
      '1',
      'start x',
      'read x undefined UTF-8 1.0',
      '1',
      '2',
      'end x',
      'start t',
      '4',
      'end t',
      'start m',
      '1',
      '2',
      'end m',
      '3',
      '4',
      '2',
    ]);
  });

  it('works without externalEntity, and reports the detected encoding of bytes', () => {
    const bytes = new TextEncoder().encode('<b/>');
    const calls: string[] = [];
    const plain = new XMLInputFactory(withFiles({ 'x.xml': bytes })).createStreamReader(`${DOCTYPE}<a>&x;</a>`);
    plain[SET_ENTITY_LISTENER]({ startEntity: (n) => calls.push(n), endEntity: (n) => calls.push(n) });
    while (plain.next() !== EventType.END_DOCUMENT);
    expect(calls).toEqual(['x', 'x']);
    const encodings: unknown[] = [];
    const detailed = new XMLInputFactory(withFiles({ 'x.xml': bytes })).createStreamReader(`${DOCTYPE}<a>&x;</a>`);
    detailed[SET_ENTITY_LISTENER]({
      startEntity: () => undefined,
      endEntity: () => undefined,
      externalEntity: (...args) => encodings.push(args),
    });
    while (detailed.next() !== EventType.END_DOCUMENT);
    expect(encodings).toEqual([['x', 'utf-8', undefined, undefined]]);
  });

  it('stops telling a listener once it is replaced with undefined', () => {
    const r = new XMLInputFactory().createStreamReader(`${DOCTYPE}<a>&t;<b/>&t;</a>`);
    const calls: string[] = [];
    r[SET_ENTITY_LISTENER]({ startEntity: (name) => calls.push(name), endEntity: () => undefined });
    while (r.next() !== EventType.END_ELEMENT);
    r[SET_ENTITY_LISTENER](undefined);
    while (r.next() !== EventType.END_DOCUMENT);
    expect(calls).toEqual(['t']);
  });
});
