import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { EventType, type InputOptions } from '@exemplarjs/xml';
import {
  ANCESTOR_XML_ATTRIBUTES,
  ENCLOSING_BASE,
  EXTERNAL_ENTITY,
  NAMESPACES_IN_SCOPE,
  type StreamReader as Cursor,
} from '@exemplarjs/xml/internal';

const FILES: Files = {
  'file:///doc/sub/part.xml': '<!DOCTYPE p [<!ENTITY x SYSTEM "x.ent">]><p xmlns:p="urn:p" xml:lang="fr"><q/>&x;</p>',
  'file:///doc/sub/x.ent': '<v/>',
  'file:///doc/e.ent': '<w/><xi:include href="sub/part.xml"/>',
};

/** A reader of a document whose root `r` has some content, moved to the start or end tag of the first element of a name. */
function readerAt(name: string, content: string, type: EventType = EventType.START_ELEMENT, source = MAIN): Cursor {
  const options: InputOptions = { applyAttributeDefaults: true };
  const reader = factory(FILES, { options }).createStreamReader({
    text: `<!DOCTYPE r [<!ENTITY e SYSTEM "e.ent">]><r ${XI} xml:lang="en" xml:base="b/">${content}</r>`,
    systemId: source,
  }) as Cursor;
  while (reader.next() !== type || reader.localName() !== name);
  return reader;
}

const INCLUDE = '<xi:include href="../sub/part.xml"/>';

describe('XIncludeReader: what is in scope at an included element', () => {
  it('has the namespaces around the xi:include and its own, at its start and end tags', () => {
    for (const type of [EventType.START_ELEMENT, EventType.END_ELEMENT]) {
      const namespaces = readerAt('q', INCLUDE, type)[NAMESPACES_IN_SCOPE]();
      expect([...namespaces.keys()].toSorted()).toEqual(['p', 'xi']);
    }
  });

  it('has the namespaces of its own document outside an inclusion', () => {
    expect([...readerAt('s', '<s xmlns:s="urn:s"/>')[NAMESPACES_IN_SCOPE]().keys()].toSorted()).toEqual(['s', 'xi']);
  });

  it('has the xml: attributes of its ancestors in the result, not of the xi:include', () => {
    const top = readerAt('p', '<xi:include href="../sub/part.xml" xml:space="preserve"/>');
    expect(new Map(top[ANCESTOR_XML_ATTRIBUTES]()).get('xml:lang')).toBe('en');
    expect(new Map(top[ANCESTOR_XML_ATTRIBUTES]()).has('xml:space')).toBe(false);
    expect(new Map(readerAt('q', INCLUDE)[ANCESTOR_XML_ATTRIBUTES]()).get('xml:lang')).toBe('fr');
    const fallback = '<xi:include href="none"><xi:fallback xml:space="preserve"><s/></xi:fallback></xi:include>';
    expect(new Map(readerAt('s', fallback)[ANCESTOR_XML_ATTRIBUTES]()).has('xml:space')).toBe(false);
  });
});

describe('XIncludeReader: the base URI around the current event (XML Base §4.2)', () => {
  it('is the cursor’s own outside an inclusion', () => {
    expect(readerAt('s', '<s/>')[ENCLOSING_BASE]).toEqual({ startURI: MAIN, references: ['b/'] });
  });

  it('is that around the xi:include for what replaces it, and the including element’s below that', () => {
    expect(readerAt('p', INCLUDE)[ENCLOSING_BASE]).toEqual({ startURI: 'file:///doc/b/', references: [] });
    expect(readerAt('q', INCLUDE)[ENCLOSING_BASE]).toEqual({ startURI: 'file:///doc/sub/part.xml', references: [] });
    const fallback = '<xi:include href="none"><xi:fallback><s/></xi:fallback></xi:include>';
    expect(readerAt('s', fallback)[ENCLOSING_BASE]).toEqual({ startURI: 'file:///doc/b/', references: [] });
  });

  it('has no start when the document’s URI is unknown', () => {
    const reader = factory(FILES).createStreamReader(
      `<r ${XI}><xi:include href="file:///doc/sub/part.xml"/></r>`
    ) as Cursor;
    while (reader.next() !== EventType.START_ELEMENT || reader.localName() !== 'p');
    expect(reader[ENCLOSING_BASE]).toEqual({ startURI: undefined, references: [] });
  });

  it('resolves against the document’s URI when neither is absolute', () => {
    const text = `<r ${XI} xml:base="b/"><xi:include href="file:///doc/sub/part.xml"/></r>`;
    const reader = factory(FILES).createStreamReader({ text, systemId: 'main.xml' }) as Cursor;
    while (reader.next() !== EventType.START_ELEMENT || reader.localName() !== 'p');
    expect(reader[ENCLOSING_BASE]).toEqual({ startURI: 'main.xml', references: ['b/'] });
  });

  it('starts from the external entity there, the included document’s or else the one around the xi:include', () => {
    const inIncluded = readerAt('v', INCLUDE);
    expect(inIncluded[EXTERNAL_ENTITY]?.uri).toBe('file:///doc/sub/x.ent');
    expect(inIncluded[ENCLOSING_BASE]).toEqual({ startURI: 'file:///doc/sub/x.ent', references: [] });
    const aroundInclude = readerAt('p', '&e;');
    expect(aroundInclude[EXTERNAL_ENTITY]?.uri).toBe('file:///doc/e.ent');
    expect(aroundInclude[ENCLOSING_BASE]).toEqual({ startURI: 'file:///doc/e.ent', references: [] });
  });

  it('says an entity that a pointer reads again is the one the xi:include is in, but another one is not', () => {
    const files = { 'file:///doc/e.ent': '<w/><u/><xi:include xpointer="element(/1/1)"/>' };
    /** The entities of each `w`: first as the entity is read, and then as the xi:include gives it. */
    const entitiesOf = (content: string) => {
      const reader = factory(files).createStreamReader({
        text: `<!DOCTYPE r [<!ENTITY e SYSTEM "e.ent">]><r ${XI}>${content}</r>`,
        systemId: MAIN,
      }) as Cursor;
      const entities = [];
      for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next())
        if (type === EventType.START_ELEMENT && reader.localName() === 'w') entities.push(reader[EXTERNAL_ENTITY]);
      return entities;
    };
    const [own, again] = entitiesOf('&e;');
    expect([own?.uri, again === own]).toEqual(['file:///doc/e.ent', true]);
    files['file:///doc/e.ent'] = '<w/>';
    const [first, other] = entitiesOf('&e;<xi:include xpointer="element(/1/1)"/>');
    expect([other?.uri, other === first]).toEqual(['file:///doc/e.ent', false]);
  });
});
