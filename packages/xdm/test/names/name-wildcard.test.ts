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
    expect([title.matches(names, first), title.matches(names, para), title.matches(names, first)]).toEqual([
      true,
      false,
      true,
    ]);
    const later = names.code('title', '');
    expect(title.matches(names, later)).toBe(true);
    const other = new NameTable();
    expect(title.matches(other, other.code('para', ''))).toBe(false);
    // The answers for the first table are kept while another is asked about.
    expect([title.matches(names, later), title.matches(other, 0)]).toEqual([true, false]);
  });

  it('says whether any name of a table matches', () => {
    const names = new NameTable();
    names.code('a:title', 'urn:a');
    expect([
      NameWildcard.withLocalName('title').anyNameMatches(names),
      NameWildcard.withLocalName('para').anyNameMatches(names),
      NameWildcard.inNamespace('urn:a').anyNameMatches(names),
      NameWildcard.inNamespace('').anyNameMatches(names),
    ]).toEqual([true, false, true, false]);
  });
});
