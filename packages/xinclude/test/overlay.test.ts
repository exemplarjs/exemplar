import { describe, expect, it } from 'vitest';
import { type StreamReader, XMLInputFactory } from '@exemplarjs/xml';
import type { ExternalEntity } from '@exemplarjs/xml/internal';
import { endTagOverlay, topOverlay, type TopScope } from '@/overlay';
import { BaseURI } from '@/scopes';

const XML_NS = 'http://www.w3.org/XML/1998/namespace';
const XMLNS_NS = 'http://www.w3.org/2000/xmlns/';
const FIXUPS = { fixupBaseURIs: true, fixupLanguage: true };
const BASE = 'file:///doc/main.xml';

/** A reader at a document's first start tag. */
function startTag(xml: string): StreamReader {
  const reader = new XMLInputFactory().createStreamReader(xml);
  reader.next();
  return reader;
}

/** What is in scope at an element: its base URI, language, namespace bindings and external entity. */
function scope(
  uri: string,
  lang?: string,
  namespaces: Record<string, string> = {},
  { enclosingBaseURI = uri, entity }: { enclosingBaseURI?: string; entity?: ExternalEntity } = {}
): TopScope {
  const base = new BaseURI(undefined, uri);
  const bindings = new Map(Object.entries(namespaces));
  return { base, sourceBase: base, lang, namespaces: bindings, xmlAttributes: undefined, entity, enclosingBaseURI };
}

describe('topOverlay (XInclude §4.5.5, §4.5.6)', () => {
  it('changes nothing when the element has its parent’s base URI, language and namespaces', () => {
    expect(topOverlay(startTag('<a/>'), scope(BASE, 'en'), scope(BASE, 'en'), FIXUPS, false)).toBeUndefined();
  });

  it('adds an xml:base relative to the parent’s, in place of the element’s own', () => {
    const overlay = topOverlay(
      startTag('<a xml:base="x/" b="1"/>'),
      scope('file:///doc/x/'),
      scope(BASE),
      FIXUPS,
      false
    );
    expect(overlay).toEqual({
      retained: [1],
      added: [{ name: 'xml:base', localName: 'base', prefix: 'xml', namespaceURI: XML_NS, value: 'x/' }],
      declarations: [],
    });
  });

  it('adds an xml:lang when the language differs, ignoring case, and an empty one under a parent with one', () => {
    /** The attributes the overlay for `<a/>` adds, as names and values. */
    const lang = (own: string | undefined, parent: string): string[][] | undefined => {
      const overlay = topOverlay(startTag('<a/>'), scope(BASE, own), scope(BASE, parent), FIXUPS, false);
      return overlay?.added.map((a) => [a.name, a.value]);
    };
    expect(lang('fr', 'en')).toEqual([['xml:lang', 'fr']]);
    expect(lang(undefined, 'en')).toEqual([['xml:lang', '']]);
    expect(lang('EN', 'en')).toBeUndefined();
    const own = startTag('<a xml:lang="fr"/>');
    expect(topOverlay(own, scope(BASE, 'fr'), scope(BASE, 'en'), FIXUPS, false)).toBeUndefined();
  });

  it('declares the bindings the parent lacks, and undeclares a default namespace the parent has', () => {
    const inScope = scope(BASE, undefined, { p: 'urn:p' });
    const parent = scope(BASE, undefined, { '': 'urn:d' });
    expect(topOverlay(startTag('<a/>'), inScope, parent, FIXUPS, false)?.declarations).toEqual([
      ['p', 'urn:p'],
      ['', ''],
    ]);
    expect(topOverlay(startTag('<a xmlns:p="urn:p"/>'), inScope, scope(BASE), FIXUPS, false)).toBeUndefined();
  });

  it('gives the declarations as attributes too with namespacePrefixes, before the fix-ups', () => {
    const overlay = topOverlay(
      startTag('<a/>'),
      scope('file:///doc/x/a.xml', undefined, { p: 'urn:p' }),
      scope(BASE),
      FIXUPS,
      true
    );
    expect(overlay?.added.map((a) => [a.name, a.namespaceURI, a.value])).toEqual([
      ['xmlns:p', XMLNS_NS, 'urn:p'],
      ['xml:base', XML_NS, 'x/a.xml'],
    ]);
  });

  it('adds no xml:base where the base URI around the element is the parent’s, as its own then gives the same', () => {
    const inScope = scope('file:///doc/x/', undefined, {}, { enclosingBaseURI: BASE });
    expect(topOverlay(startTag('<a xml:base="x/"/>'), inScope, scope(BASE), FIXUPS, false)).toBeUndefined();
  });

  it('adds an absolute xml:base at the top of an external entity, unless the base URI is not known', () => {
    const added = (uri: string, parentURI: string, entityURI = 'file:///ents/e.xml'): string[] | undefined => {
      const inScope = scope(uri, undefined, {}, { entity: { uri: entityURI } as ExternalEntity });
      return topOverlay(startTag('<a/>'), inScope, scope(parentURI), FIXUPS, false)?.added.map(({ value }) => value);
    };
    expect(added('file:///doc/x/a.xml', BASE)).toEqual(['file:///doc/x/a.xml']);
    expect(added(BASE, BASE)).toEqual([BASE]);
    expect(added('', '')).toBeUndefined();
    // Relative where it is the same from the entity and from the parent.
    expect(added('file:///doc/x/a.xml', BASE, 'file:///doc/e.xml')).toEqual(['x/a.xml']);
    const parent = scope(BASE, undefined, {}, { entity: { uri: 'file:///ents/e.xml' } as ExternalEntity });
    const overlay = topOverlay(startTag('<a/>'), scope('file:///doc/x/a.xml'), parent, FIXUPS, false);
    expect(overlay?.added.map(({ value }) => value)).toEqual(['file:///doc/x/a.xml']);
  });

  it('makes no fix-ups when none are asked for', () => {
    const inScope = scope('file:///doc/x/a.xml', 'fr', { p: 'urn:p' });
    const fixups = { fixupBaseURIs: false, fixupLanguage: false };
    expect(topOverlay(startTag('<a/>'), inScope, scope(BASE, 'en'), fixups, false)).toEqual({
      retained: [],
      added: [],
      declarations: [['p', 'urn:p']],
    });
  });
});

describe('endTagOverlay', () => {
  it('has no attributes, and the declarations added to the start tag', () => {
    expect(endTagOverlay([['p', 'urn:p']])).toEqual({ retained: [], added: [], declarations: [['p', 'urn:p']] });
  });
});
