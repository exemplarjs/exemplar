import { describe, expect, it } from 'vitest';
import { hasElementContent } from '@/cursor/element-content';
import { createFilteredReader } from '@/filters';
import { EventType, type InputOptions, type StreamReader, XMLInputFactory } from '@/index';

const { CHARACTERS, SPACE, END_DOCUMENT, DTD, ENTITY_REFERENCE } = EventType;

/** A DTD in which `a` has element content, `b` mixed content and `c` any. */
const DTD_SUBSET = '<!DOCTYPE a [<!ELEMENT a (b|c)*><!ELEMENT b (#PCDATA)><!ELEMENT c ANY><!ENTITY e "x">]>';

/** The text events a reader reports, with the text of each, and entity references by name. */
function readTextEvents(reader: StreamReader): string[] {
  const found: string[] = [];
  for (let event = reader.next(); event !== END_DOCUMENT; event = reader.next()) {
    if (event === CHARACTERS || event === SPACE) {
      found.push(`${event === SPACE ? 'space' : 'text'} ${JSON.stringify(reader.text())}`);
    } else if (event === ENTITY_REFERENCE) {
      found.push(`entity ${reader.name()}`);
    }
  }
  return found;
}

/** The text events of a document read with some options. */
function parseTextEvents(xml: string, options: InputOptions = {}): string[] {
  return readTextEvents(new XMLInputFactory(options).createStreamReader(xml));
}

describe('whitespace in element content without a validator', () => {
  it('is reported as SPACE once the DTD declares element content, as the JDK does', () => {
    expect(parseTextEvents(`${DTD_SUBSET}<a> <b> </b><!--c--> <c> </c>&e;</a>`)).toEqual([
      'space " "',
      'text " "',
      'space " "',
      'text " "',
      'text "x"',
    ]);
  });

  it('stays text when written as a character reference or a CDATA section, coalesced or not', () => {
    for (const coalescing of [false, true]) {
      expect(parseTextEvents(`${DTD_SUBSET}<a>&#32;<b/></a>`, { coalescing })).toEqual(['text " "']);
    }
    expect(parseTextEvents(`${DTD_SUBSET}<a><![CDATA[ ]]> </a>`, { coalescing: true })).toEqual(['text "  "']);
  });

  it('stays text without element declarations', () => {
    expect(parseTextEvents('<!DOCTYPE a [<!ATTLIST a x CDATA #IMPLIED>]><a> </a>')).toEqual(['text " "']);
    expect(parseTextEvents('<a> </a>')).toEqual(['text " "']);
  });

  it('is still marked when a filter drops the DTD event', () => {
    const reader = new XMLInputFactory().createStreamReader(`${DTD_SUBSET}<a> <b/></a>`);
    expect(readTextEvents(createFilteredReader(reader, (current) => current.eventType() !== DTD))).toEqual([
      'space " "',
    ]);
  });

  it('leaves entity references unexpanded when they are not replaced', () => {
    const resolve = (): never => {
      throw new Error('The entity is not to be read');
    };
    const subset = '<!DOCTYPE a [<!ELEMENT a (b*)><!ELEMENT b EMPTY><!ENTITY bad "<b>"><!ENTITY ext SYSTEM "e.xml">]>';
    const options = { replaceEntityReferences: false, entityResolver: { resolveEntity: resolve } };
    expect(parseTextEvents(`${subset}<a>&bad;&ext;</a>`, options)).toEqual(['entity bad', 'entity ext']);
  });
});

describe('hasElementContent', () => {
  it('holds for children content models, not EMPTY, ANY or mixed content', () => {
    expect(
      ['(b)*', '(b,c?)', 'EMPTY', 'ANY', '(#PCDATA|b)*', '(#PCDATA)'].map((model) => hasElementContent(model))
    ).toEqual([true, true, false, false, false, false]);
  });
});
