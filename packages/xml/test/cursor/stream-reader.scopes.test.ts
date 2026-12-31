import { cursor } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import { utf8 } from '@exemplarjs/test-support';
import { ELEMENT_DEPTH } from '@/cursor/internal';
import { EventType, XMLInputFactory } from '@/index';
import {
  ANCESTOR_XML_ATTRIBUTES,
  DOCUMENT_LENGTH,
  ELEMENT_SERIAL,
  NAMESPACES_IN_SCOPE,
  READER_OPTIONS,
} from '@/internal';

describe('the internal hooks for consumers of a reader', () => {
  it('give the options the reader reads with', () => {
    const options = cursor('<a/>', { coalescing: true })[READER_OPTIONS];
    expect([options.coalescing, options.namespaceAware]).toEqual([true, true]);
  });

  it('give each element a number of its own, the same at its start and end tags', () => {
    const reader = cursor('<a><b><c/></b><b/></a>');
    const tags: string[] = [];
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next())
      tags.push(`${type === EventType.END_ELEMENT ? '/' : ''}${reader.name()}${reader[ELEMENT_SERIAL]}`);
    expect(tags).toEqual(['a1', 'b2', 'c3', '/c3', '/b2', 'b4', '/b4', '/a1']);
  });

  it('give the depth of each element, the same at its start and end tags', () => {
    const reader = cursor('<a><b><c/></b><b/></a>');
    const depths: number[] = [];
    while (reader.next() !== EventType.END_DOCUMENT) depths.push(reader[ELEMENT_DEPTH]);
    expect(depths).toEqual([0, 1, 2, 2, 1, 1, 1, 0]);
  });

  it('give the length of a document given whole, up to its root’s start tag', () => {
    const lengths = (source: Parameters<typeof cursor>[0]): (number | undefined)[] => {
      const reader = cursor(source);
      const seen = [reader[DOCUMENT_LENGTH]];
      while (reader.next() !== EventType.END_DOCUMENT) seen.push(reader[DOCUMENT_LENGTH]);
      return [...seen, reader[DOCUMENT_LENGTH]];
    };
    const [document, comment, root, ...rest] = lengths('<!--c--><a><b/></a><!--d-->');
    expect([document, comment, root]).toEqual([27, 27, 27]);
    expect(new Set(rest)).toEqual(new Set([undefined]));
    const chunks = [utf8('<a/>')];
    expect(new Set(lengths(chunks))).toEqual(new Set([undefined]));
    const asyncReader = new XMLInputFactory().createAsyncStreamReader('<a/>');
    expect([asyncReader.eventType(), asyncReader[DOCUMENT_LENGTH]]).toEqual([EventType.NEED_INPUT, 4]);
  });

  it('give the namespace bindings in scope at the current element, the innermost of each prefix winning', () => {
    const reader = cursor('<a xmlns="urn:d" xmlns:p="urn:p"><b xmlns:p="urn:q" xmlns:r="urn:r"><c xmlns=""/></b></a>');
    const scopes: [string, string][][] = [];
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
      if (type === EventType.START_ELEMENT) scopes.push([...reader[NAMESPACES_IN_SCOPE]()]);
    }
    expect(scopes).toEqual([
      [
        ['', 'urn:d'],
        ['p', 'urn:p'],
      ],
      [
        ['', 'urn:d'],
        ['p', 'urn:q'],
        ['r', 'urn:r'],
      ],
      [
        ['', ''],
        ['p', 'urn:q'],
        ['r', 'urn:r'],
      ],
    ]);
  });

  it("give the xml: attributes of each start tag's ancestors, outermost first, forgetting those of ended elements", () => {
    const reader = cursor(
      '<!DOCTYPE a [<!ATTLIST c xml:space CDATA "preserve">]>' +
        '<a xml:lang="en" xml:base="http://e.org/"><b xml:id="b1" xml:lang="fr"><i/></b><c><d xml:lang=" de "/></c><e/></a>'
    );
    const inherited: Record<string, [string, string][]> = {};
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
      if (type === EventType.START_ELEMENT) inherited[reader.localName()] = [...reader[ANCESTOR_XML_ATTRIBUTES]()];
    }
    const a: [string, string][] = [
      ['xml:lang', 'en'],
      ['xml:base', 'http://e.org/'],
    ];
    expect(inherited).toEqual({
      a: [],
      b: a,
      i: [...a, ['xml:lang', 'fr'], ['xml:id', 'b1']],
      c: a,
      d: [...a, ['xml:space', 'preserve']],
      e: a,
    });
    expect(reader[ANCESTOR_XML_ATTRIBUTES]()).toEqual([]);
  });

  it('give no namespace bindings with namespaces off', () => {
    const reader = new XMLInputFactory({ namespaceAware: false }).createStreamReader('<a xmlns:p="urn:p"/>');
    reader.next();
    expect(reader[NAMESPACES_IN_SCOPE]().size).toBe(0);
  });
});
