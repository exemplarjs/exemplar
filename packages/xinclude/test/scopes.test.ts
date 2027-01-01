import { MAIN } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { EventType, XMLInputFactory } from '@exemplarjs/xml';
import type { StreamReader } from '@exemplarjs/xml/internal';
import { BaseURI, ScopeStack, xmlAttributeList } from '@/scopes';

const ENTITY_URI = 'file:///ents/e.xml';

/** A reader of a document that holds the external entity `e`. */
function readerOf(content: string, entity = ''): StreamReader {
  const entityResolver = { resolveEntity: () => ({ text: entity, systemId: ENTITY_URI }) };
  const factory = new XMLInputFactory({ accessExternalEntities: 'all', entityResolver });
  const text = `<!DOCTYPE a [<!ENTITY e SYSTEM "e.xml">]>${content}`;
  return factory.createStreamReader({ text, systemId: MAIN }) as StreamReader;
}

/** Enters a reader's start tags until `depth` elements are open. */
function enterTo(depth: number, scopes: ScopeStack, reader: StreamReader): void {
  while (scopes.depth < depth) if (reader.next() === EventType.START_ELEMENT) scopes.enter(reader);
}

/** What is in scope in the innermost of a document's `depth` nested elements. */
function scopesOf(depth: number, content: string, entity = ''): ScopeStack {
  const scopes = new ScopeStack(new BaseURI(undefined, MAIN));
  enterTo(depth, scopes, readerOf(content, entity));
  return scopes;
}

describe('BaseURI', () => {
  it('is its reference resolved against the one around it, or that one without a reference', () => {
    expect(new BaseURI('x/', MAIN).uri).toBe('file:///doc/x/');
    expect(new BaseURI(undefined, MAIN).uri).toBe(MAIN);
    expect([new BaseURI(undefined, '').uri, new BaseURI('x/', '').uri]).toEqual(['', 'x/']);
  });
});

describe('ScopeStack', () => {
  it('records the base URI, language, namespaces and xml: attributes in scope at each open element', () => {
    const scopes = scopesOf(
      2,
      '<a xml:base="dir/" xml:lang="en" xmlns:p="urn:p"><b xml:base="b.xml" xmlns:q="urn:q"/></a>'
    );
    expect(scopes.depth).toBe(2);
    const b = scopes.scopeAt(2);
    expect([b.base.uri, b.sourceBase, b.lang]).toEqual(['file:///doc/dir/b.xml', b.base, 'en']);
    expect([...b.namespaces]).toEqual(
      expect.arrayContaining([
        ['p', 'urn:p'],
        ['q', 'urn:q'],
      ])
    );
    expect(xmlAttributeList(b.xmlAttributes)).toEqual([
      ['xml:base', 'dir/'],
      ['xml:lang', 'en'],
      ['xml:base', 'b.xml'],
    ]);
    expect(scopes.leave()).toBe(2);
    expect(scopes.scopeAt(1).base.uri).toBe('file:///doc/dir/');
  });

  it('shares what is in scope with the element around one that changes nothing', () => {
    const scopes = scopesOf(2, '<a><b/></a>');
    expect(scopes.scopeAt(2)).toBe(scopes.scopeAt(0));
  });

  it('gives an element at the top of an external entity the entity’s base URI (XML Base §4.2)', () => {
    const scopes = scopesOf(3, '<a xml:base="dir/">&e;</a>', '<b><c xml:base="c/"/></b>');
    const bases = [1, 2, 3].map((depth) => scopes.scopeAt(depth).base.uri);
    expect(bases).toEqual(['file:///doc/dir/', ENTITY_URI, 'file:///ents/c/']);
    expect([1, 2, 3].map((depth) => scopes.scopeAt(depth).entity?.uri)).toEqual([undefined, ENTITY_URI, ENTITY_URI]);
  });

  it('takes a default for an xml:base a tag lacks', () => {
    const reader = readerOf('<a/>');
    const scopes = new ScopeStack(new BaseURI(undefined, MAIN));
    while (reader.next() !== EventType.START_ELEMENT);
    scopes.enter(reader, 'default/');
    expect(scopes.scopeAt(1).base.uri).toBe('file:///doc/default/');
  });

  it('tells the base URI around the innermost open element', () => {
    expect(scopesOf(2, '<a xml:base="dir/"><b xml:base="b/"/></a>').enclosingBaseURI).toBe('file:///doc/dir/');
    expect(scopesOf(2, '<a xml:base="dir/"><b/></a>').enclosingBaseURI).toBe('file:///doc/dir/');
    expect(new ScopeStack(new BaseURI('dir/', MAIN)).enclosingBaseURI).toBe(MAIN);
  });

  it('puts an element under another parent, where an href on it still resolves as in its source', () => {
    const parent = scopesOf(1, '<p xml:base="p/" xmlns:p="urn:p"/>').scopeAt(1);
    const reader = readerOf('<a xml:base="dir/"><b xml:lang="fr"><c xml:base="c/"/></b></a>');
    const scopes = new ScopeStack(new BaseURI(undefined, MAIN));
    enterTo(2, scopes, reader);
    scopes.reparent(parent, reader);
    const moved = scopes.scopeAt(2);
    expect([moved.base.uri, moved.sourceBase.uri, moved.lang]).toEqual(['file:///doc/p/', 'file:///doc/dir/', 'fr']);
    expect([...moved.namespaces.keys()]).toContain('p');
    expect(xmlAttributeList(moved.xmlAttributes)).toEqual([
      ['xml:base', 'p/'],
      ['xml:lang', 'fr'],
    ]);
    enterTo(3, scopes, reader);
    const below = scopes.scopeAt(3);
    expect([below.base.uri, below.sourceBase.uri]).toEqual(['file:///doc/p/c/', 'file:///doc/dir/c/']);
  });

  it('starts from what was in scope above a selected element', () => {
    const origin = scopesOf(1, '<a xml:base="dir/" xml:lang="fr" xmlns:p="urn:p"/>').scopeAt(1);
    const scopes = new ScopeStack(new BaseURI(undefined, 'file:///part.xml'));
    scopes.setOrigin(origin);
    expect(scopes.scopeAt(0)).toBe(origin);
  });
});
