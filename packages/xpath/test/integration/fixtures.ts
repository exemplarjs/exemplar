import { XdmAtomicValue, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { type ResolvedSource, type URIResolver, XMLInputFactory } from '@exemplarjs/xml';
import {
  type CollectionResolver,
  collectionMap,
  type EvaluationOptions,
  type ResourceOptions,
  XPathCompiler,
} from '@/index';
import { resolverOf } from '../helpers/resources.ts';

/** The base URI every fixture lives under, and the compilers' static base URI. */
export const BASE_URI = 'http://example.com/data/';

/** The URIs of the fixtures. */
export const BOOKS_URI = `${BASE_URI}books.xml`;
export const FEED_URI = `${BASE_URI}feed.xml`;
export const NOTES_URI = `${BASE_URI}notes.txt`;
const LATIN_URI = `${BASE_URI}latin.txt`;
const CONFIG_URI = `${BASE_URI}config.json`;
const BROKEN_URI = `${BASE_URI}broken.xml`;
export const SHELF_URI = `${BASE_URI}shelf`;
const MIXED_URI = `${BASE_URI}mixed`;

/**
 * A library of three books, with IDs and IDREFS declared in its DTD, a namespace, `xml:lang`,
 * mixed content, a comment and a processing instruction. Most cases run with it as their context.
 */
export const BOOKS_XML = `<?xml version="1.0"?>
<!DOCTYPE library [
  <!ATTLIST book id ID #IMPLIED>
  <!ATTLIST ref to IDREFS #IMPLIED>
]>
<!-- three books -->
<library xmlns:dc="http://purl.org/dc/elements/1.1/" xml:lang="en">\
<book id="b1" year="1965"><dc:title>Dune</dc:title><author>Frank Herbert</author><price>12.50</price>\
<tags>sf classic</tags><note> A  <em>desert</em>  planet. </note></book>\
<book id="b2" year="1815"><dc:title>Emma</dc:title><author>Jane Austen</author><price>8</price>\
<tags>romance classic</tags></book>\
<book id="b3" year="1973" xml:lang="de-AT"><dc:title>Momo</dc:title><author>Michael Ende</author><price>9.99</price>\
<tags>fantasy</tags><ref to="b1 b2"/></book>\
<?shelf by-year?></library>`;

/** An Atom feed: a default namespace, a prefix bound twice to different namespaces, and `xml:base`. */
export const FEED_XML =
  '<feed xmlns="http://www.w3.org/2005/Atom" xmlns:x="urn:x" xml:base="http://example.com/feeds/">' +
  '<title>News</title><entry x:id="e1"><title>One</title><link href="one.html"/></entry>' +
  '<entry x:id="e2" xmlns:x="urn:x2"><title>Two</title></entry></feed>';

/** Three lines of text, ending in LF, CR LF and LF. */
export const NOTES_TEXT = 'first line\nsecond line\r\nthird line\n';

/** `café` in ISO-8859-1. */
const LATIN_BYTES = new Uint8Array([0x63, 0x61, 0x66, 0xe9]);

/** A JSON object with every kind of JSON value. */
export const CONFIG_JSON = '{"name":"exemplar","version":3,"ratio":0.5,"tags":["xml","xpath"],"on":true,"off":null}';

/** The resources every resolver supplies, by absolute URI. */
const RESOURCES: Readonly<Record<string, ResolvedSource>> = {
  [BOOKS_URI]: { text: BOOKS_XML, systemId: BOOKS_URI },
  [FEED_URI]: { text: FEED_XML, systemId: FEED_URI },
  [NOTES_URI]: { text: NOTES_TEXT, systemId: NOTES_URI },
  [LATIN_URI]: { bytes: LATIN_BYTES, systemId: LATIN_URI },
  [CONFIG_URI]: { text: CONFIG_JSON, systemId: CONFIG_URI },
  [BROKEN_URI]: { text: '<open>', systemId: BROKEN_URI },
};

/** Parses documents as the evaluations' resolvers would. */
const builder = new XdmDocumentBuilder(new XMLInputFactory());

/** A document parsed from text, with the URI its base URI and document URI come from. */
export function parse(text: string, systemId: string): XdmNode {
  return builder.parse({ text, systemId });
}

/** The books document, the context item of most cases. */
export const BOOKS = parse(BOOKS_XML, BOOKS_URI);

/** The collections: the shelf, also the default collection, of both documents, and one that also holds a string. */
const COLLECTIONS = collectionMap(
  { [SHELF_URI]: [BOOKS_URI, FEED_URI], [MIXED_URI]: [FEED_URI, XdmAtomicValue.string('loose')] },
  SHELF_URI
);

/** A URI resolver over the fixtures that answers at once, or with a promise when `isAsync`; it records each URI asked for. */
export function fixtureResolver(isAsync: boolean): URIResolver & { readonly asked: string[] } {
  return resolverOf(RESOURCES, isAsync);
}

/** The fixtures' collection resolver, answering at once, or with a promise when `isAsync`. */
export function collectionResolver(isAsync: boolean): CollectionResolver {
  if (!isAsync) return COLLECTIONS;
  return { resolveCollection: (uri) => Promise.resolve(COLLECTIONS.resolveCollection(uri)) };
}

/** Every resource setting: both resolvers, and the books document known in advance, so that `doc` gives the context's tree. */
export function fixtureResources(isAsync: boolean): ResourceOptions {
  return {
    uriResolver: fixtureResolver(isAsync),
    collectionResolver: collectionResolver(isAsync),
    documents: new Map([[BOOKS_URI, BOOKS]]),
    builder,
  };
}

/** The moment every evaluation runs at, in an implicit timezone an hour east of UTC. */
export const TEMPORAL = { currentDateTime: new Date('2026-11-28T10:15:30.250Z'), implicitTimezone: '+01:00' } as const;

/** The evaluation options of the cases: the fixed moment, and every resource. */
export function fixtureOptions(isAsync: boolean): EvaluationOptions {
  return { temporal: TEMPORAL, resources: fixtureResources(isAsync) };
}

/** A function that gives back what it is given. The compiler knows nothing of it, and so nothing of what it gives. */
export const SAME = new XPathCompiler().compile('function($items) { $items }').evaluate(null);

/** Holds an expression back until a resource is known, when the evaluation is asynchronous. */
export const awaited = (expression: string): string => `(${expression})[unparsed-text-available('no' || 'tes.txt')]`;
