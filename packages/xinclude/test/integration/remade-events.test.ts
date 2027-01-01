import { elementBases } from '@test/helpers/trees';
import { factory, type Files, MAIN } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { type Document, DocumentBuilder } from '@exemplarjs/dom';
import { XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { EventType, QName, type XMLEvent, XMLEventFactory } from '@exemplarjs/xml';

/** What builds trees of each kind. */
const BUILDERS: readonly (readonly [string, () => { build(events: Iterable<XMLEvent>): Document | XdmNode }])[] = [
  ['DOM', () => new DocumentBuilder()],
  ['XDM', () => new XdmDocumentBuilder()],
];

const ENTITY = 'file:///doc/e.xml';
const SUB = 'file:///doc/sub/';
const FILES: Files = { [ENTITY]: '<s xml:base="sub/"><t/></s><u/>' };
const DOCTYPE = '<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]>';
const SOURCE = { systemId: MAIN, text: `${DOCTYPE}<a>&e;<c/></a>` };
const BASES = [`a ${MAIN}`, `s ${SUB}`, `t ${SUB}`, `u ${ENTITY}`, `c ${MAIN}`];
/** The bases with an element `w` of the program's own around `t`. */
const WRAPPED_BASES = BASES.toSpliced(2, 0, `w ${SUB}`);

describe.each(BUILDERS)('the base URIs in a %s tree of events a program makes', (_kind, newBuilder) => {
  const events = new XMLEventFactory();

  /** The events of the document, with entities' boundaries or without. */
  const read = (reportEntityBoundaries: boolean): XMLEvent[] => [
    ...factory(FILES, { options: { reportEntityBoundaries } }).createEventReader(SOURCE),
  ];

  /** Makes a start tag again with an attribute more; any other event stays as it is. */
  function withAttribute(event: XMLEvent, maker = events): XMLEvent {
    if (event.type !== EventType.START_ELEMENT) return event;
    return maker.createStartElement(
      event.name,
      [...event.attributes, maker.createAttribute('n', '1')],
      event.namespaces
    );
  }

  it.each([true, false])('are right below a start tag made again, with reportEntityBoundaries %s', (boundaries) => {
    const made = read(boundaries).map((event) =>
      event.type === EventType.START_ELEMENT && event.name.localName === 's' ? withAttribute(event) : event
    );
    expect(elementBases(newBuilder().build(made))).toEqual(BASES);
  });

  it.each([true, false])('are right in an element put into an entity, with reportEntityBoundaries %s', (boundaries) => {
    const made = read(boundaries).flatMap((event) => {
      if (event.type === EventType.START_ELEMENT && event.name.localName === 't')
        return [events.createStartElement(new QName('', 'w')), event];
      if (event.type === EventType.END_ELEMENT && event.name.localName === 't')
        return [event, events.createEndElement(new QName('', 'w'))];
      return [event];
    });
    expect(elementBases(newBuilder().build(made))).toEqual(WRAPPED_BASES);
  });

  it('are right when every start tag is made again where it was, between an entity’s boundaries', () => {
    const made = read(true).map((event) => {
      const maker = new XMLEventFactory();
      maker.setLocation(event.location);
      return withAttribute(event, maker);
    });
    expect(elementBases(newBuilder().build(made))).toEqual(BASES);
  });
});

describe.each(BUILDERS)('the base URIs in a %s tree of events that inherit from a reader’s', (_kind, newBuilder) => {
  it('are those of their own locations', () => {
    const moved = [...factory({}).createEventReader({ systemId: MAIN, text: '<a/>' })].map((event): XMLEvent => {
      const location = { ...event.location, systemId: 'https://h/main.xml' };
      return Object.create(event, { location: { value: location } }) as XMLEvent;
    });
    expect(elementBases(newBuilder().build(moved))).toEqual(['a https://h/main.xml']);
  });
});
