import { describe, expect, it } from 'vitest';
import { NameTable, NameWildcard } from '@/index';

describe('NameWildcard', () => {
  it('matches names by local name, or by namespace', () => {
    const title = NameWildcard.withLocalName('title');
    const inA = NameWildcard.inNamespace('urn:a');
    expect([title.localName, title.namespaceURI, inA.localName, inA.namespaceURI]).toEqual([
      'title',
      undefined,
      undefined,
      'urn:a',
    ]);
    const names = [
      { localName: 'title', namespaceURI: 'urn:a' },
      { localName: 'title', namespaceURI: '' },
      { localName: 'para', namespaceURI: 'urn:a' },
    ];
    expect(names.map((name) => title.matchesName(name))).toEqual([true, true, false]);
    expect(names.map((name) => inA.matchesName(name))).toEqual([true, false, true]);
  });

  it('matches the names codes of a table stand for, as the table gains names and for another table', () => {
    const names = new NameTable();
    const title = NameWildcard.withLocalName('title');
    const first = names.code('a:title', 'urn:a');
    const para = names.code('para', '');
    expect([first, para, first].map((code) => title.matches(names, code))).toEqual([true, false, true]);
    const later = names.code('title', '');
    expect(title.matches(names, later)).toBe(true);
    const other = new NameTable();
    expect(title.matches(other, other.code('para', ''))).toBe(false);
    // The answers for the first table are kept while another is asked about.
    expect([title.matches(names, later), title.matches(other, 0)]).toEqual([true, false]);
  });

  it('matches any of several names and wildcards, among them those of another union', () => {
    const union = NameWildcard.anyOf([
      { localName: 'para', namespaceURI: '' },
      NameWildcard.anyOf([NameWildcard.withLocalName('title'), NameWildcard.inNamespace('urn:a')]),
    ]);
    const names = new NameTable();
    const matches = (name: string, namespaceURI: string) => union.matches(names, names.code(name, namespaceURI));
    expect([matches('para', ''), matches('b:title', 'urn:b'), matches('a:x', 'urn:a')]).toEqual([true, true, true]);
    expect([matches('b:para', 'urn:b'), matches('x', '')]).toEqual([false, false]);
  });

  it('says whether any name of a table matches', () => {
    const names = new NameTable();
    names.code('a:title', 'urn:a');
    expect([
      NameWildcard.withLocalName('title').anyNameMatches(names),
      NameWildcard.withLocalName('para').anyNameMatches(names),
      NameWildcard.inNamespace('urn:a').anyNameMatches(names),
      NameWildcard.inNamespace('urn:b').anyNameMatches(names),
    ]).toEqual([true, false, true, false]);
    const note = { localName: 'note', namespaceURI: 'urn:a' };
    expect(NameWildcard.anyOf([note, { ...note, localName: 'title' }]).anyNameMatches(names)).toBe(true);
    expect(NameWildcard.anyOf([note, NameWildcard.withLocalName('para')]).anyNameMatches(names)).toBe(false);
  });
});
