import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { EventType } from '@exemplarjs/xml';
import { SET_ENTITY_LISTENER, type StreamReader as Cursor } from '@exemplarjs/xml/internal';

const DTD = '<!DOCTYPE d [<!ENTITY i "<b/>t"><!ENTITY o "<x/>&i;<y/>"><!ENTITY f "<xi:fallback>u</xi:fallback>">]>';
const FILES: Files = { 'file:///doc/part.xml': `${DTD}<d>&i;<k/>&o;</d>` };

/** The events of a document whose element `d` has some content, entity boundaries included, as `+name`, `-name`, tags and text. */
function eventsOf(content: string): string[] {
  const reader = factory(FILES, { options: { reportEntityBoundaries: true } }).createStreamReader({
    text: `${DTD}<d ${XI}>${content}</d>`,
    systemId: MAIN,
  });
  const marks = { [EventType.START_ENTITY]: '+', [EventType.END_ENTITY]: '-', [EventType.END_ELEMENT]: '/' };
  const events: string[] = [];
  for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
    if (type === EventType.DTD) continue;
    const isText = type === EventType.CHARACTERS;
    events.push(
      isText ? reader.text() : `${(marks as Partial<Record<EventType, string>>)[type] ?? ''}${reader.name()}`
    );
  }
  return events.slice(1, -1);
}

describe('XIncludeReader: entity boundaries (reportEntityBoundaries)', () => {
  it('reports those of an included document among its content', () => {
    expect(eventsOf('<xi:include href="part.xml"/>')).toEqual([
      'd',
      '+i',
      'b',
      '/b',
      't',
      '-i',
      'k',
      '/k',
      '+o',
      'x',
      '/x',
      '+i',
      'b',
      '/b',
      't',
      '-i',
      'y',
      '/y',
      '-o',
      '/d',
    ]);
  });

  it('reports those around an element a pointer selects, and none that end before it', () => {
    const around = ['+o', '+i', 'b', '/b', '-i', '-o'];
    expect(eventsOf('<xi:include href="part.xml" xpointer="element(/1/4)"/>')).toEqual(around);
    expect(eventsOf('<m>&i;&o;</m><xi:include xpointer="element(/1/1/3)"/>').slice(-6)).toEqual(around);
  });

  it('leaves out one that holds only what an xi:include ignores', () => {
    expect(eventsOf('<xi:include href="part.xml" xpointer="element(/1/2)">&i;</xi:include>')).toEqual(['k', '/k']);
  });

  it('reports one that holds a fallback that is given', () => {
    expect(eventsOf('<xi:include href="none.xml">&f;</xi:include>')).toEqual(['+f', 'u', '-f']);
  });

  it('gives a deferred start no target, data or white space', () => {
    const reader = factory(FILES, { options: { reportEntityBoundaries: true } }).createStreamReader({
      text: `<d ${XI}><xi:include href="part.xml" xpointer="element(/1/3)"/></d>`,
      systemId: MAIN,
    });
    while (reader.next() !== EventType.START_ENTITY);
    expect([reader.name(), reader.text(), reader.piTarget(), reader.piData(), reader.isWhitespace()]).toEqual([
      'o',
      '',
      '',
      '',
      false,
    ]);
    expect(reader.location()).toMatchObject({ line: 1, systemId: 'file:///doc/part.xml' });
  });

  it('gives an event object of a deferred start the location where the entity started', () => {
    const events = factory(FILES, { options: { reportEntityBoundaries: true } }).createEventReader({
      text: `<d ${XI}><xi:include href="part.xml" xpointer="element(/1/3)"/></d>`,
      systemId: MAIN,
    });
    const start = [...events].find(({ type }) => type === EventType.START_ENTITY);
    const column = (FILES['file:///doc/part.xml'] as string).indexOf('&o;') + 1;
    expect(start?.location).toMatchObject({ line: 1, column, systemId: 'file:///doc/part.xml' });
  });
});

describe('XIncludeReader: the entity listener', () => {
  it('is told which entities are an included document’s', () => {
    const reader = factory(FILES).createStreamReader({
      text: `${DTD}<d ${XI}>&i;<xi:include href="part.xml" xpointer="element(/1/1)"/></d>`,
      systemId: MAIN,
    }) as Cursor;
    const calls: string[] = [];
    reader[SET_ENTITY_LISTENER]({
      startEntity: (name, isIncluded) => calls.push(`+${name} ${isIncluded}`),
      endEntity: (name) => calls.push(`-${name}`),
    });
    while (reader.next() !== EventType.END_DOCUMENT);
    expect(calls).toEqual(['+i false', '-i', '+i true', '-i']);
  });
});
