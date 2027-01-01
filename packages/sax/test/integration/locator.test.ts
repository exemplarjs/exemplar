import { describe, expect, it } from 'vitest';
import { XMLInputFactory } from '@exemplarjs/xml';
import { type Locator, type SAXHandler, SAXParser, XMLFilterImpl } from '@/index';

/** The locator's public and system identifiers at the root element, for a source object. */
function identifiersOf(source: { text: string; systemId?: string; publicId?: string }): string[] {
  let locator: Locator | undefined;
  let seen: string[] = [];
  new SAXParser().parse(source, {
    setDocumentLocator: (given) => {
      locator = given;
    },
    startElement: () => {
      seen = [String(locator?.publicId), String(locator?.systemId)];
    },
  });
  return seen;
}

describe('the locator of a source object (SAX Locator)', () => {
  it('reports the public identifier a source object gives, with or without a system identifier', () => {
    expect(identifiersOf({ text: '<a/>', publicId: '-//D//EN' })).toEqual(['-//D//EN', 'undefined']);
    expect(identifiersOf({ text: '<a/>', publicId: '-//D//EN', systemId: 'file:///d.xml' })).toEqual([
      '-//D//EN',
      'file:///d.xml',
    ]);
  });
});

describe('the locator during an error in an external entity', () => {
  it('is where the error is, and then where the element it is in starts', () => {
    const factory = new XMLInputFactory({
      accessExternalEntities: 'all',
      entityResolver: {
        resolveEntity: ({ name }) =>
          name === 'e' ? { text: '\n<b\n k="&u;"/>', systemId: 'file:///e.ent' } : undefined,
      },
    });
    const seen: string[] = [];
    let locator: Locator | undefined;
    const record = (call: string) => seen.push(`${call} ${locator?.systemId} ${locator?.lineNumber}`);
    // The reference to `u` is no fatal error, as the parameter entity is not read (XML 1.0 §4.1).
    const text = '<!DOCTYPE r [<!ENTITY e SYSTEM "e.ent"><!ENTITY % p SYSTEM "p.ent">%p;]><r>&e;</r>';
    new SAXParser(factory).parse(
      { text, systemId: 'file:///d.xml' },
      {
        setDocumentLocator: (given) => {
          locator = given;
        },
        error: () => record('error'),
        startElement: (_uri, _localName, qName) => record(qName),
      }
    );
    expect(seen).toEqual(['r file:///d.xml 1', 'error file:///e.ent 3', 'b file:///e.ent 2']);
  });
});

it('gives a handler that answers to every name only the calls of the SAX interfaces', () => {
  const calls: string[] = [];
  const recordsAll: SAXHandler = new Proxy({}, { get: (_target, name) => () => calls.push(`${String(name)}`) });
  new SAXParser().parse('<a/>', recordsAll);
  expect(calls).toEqual(['setDocumentLocator', 'startDocument', 'startElement', 'endElement', 'endDocument']);
});

describe('a locator a filter passes on', () => {
  it('is the object the handler is given, however many filters are between them', () => {
    const own = { ...({} as Locator), systemId: 'file:///own.xml' };
    class ReplaceLocator extends XMLFilterImpl {
      override setDocumentLocator(): void {
        super.setDocumentLocator(own);
      }
    }
    const given: Locator[] = [];
    const handler: SAXHandler = { setDocumentLocator: (locator) => given.push(locator) };
    const filter = new ReplaceLocator(new XMLFilterImpl(handler));
    new SAXParser().parse('<a/>', new XMLFilterImpl(filter));
    expect(given).toEqual([own]);
    expect(given[0]).toBe(own);
  });
});
