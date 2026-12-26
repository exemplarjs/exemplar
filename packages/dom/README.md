# @exemplarjs/dom

A W3C DOM Level 3 Core tree for JavaScript, built by exemplar's W3C-conformant XML reader.

## Why exemplar

Our mission is a single, integrated XML ecosystem for JavaScript. Every part, from the reader to XSLT, is built to the
same standards and made to work with the others: what Java developers rely on in StAX, SAX, DOM and JAXP, plus XPath 3.1
and XSLT 3.0, with no dependencies. Supported on Node, Bun and major browsers.

- **Standards compliant** - Tested against the W3C conformance suites, with
  [the results](https://exemplar.l47.net/reference/conformance) published.
- **Fast** - [Full benchmarks](https://exemplar.l47.net/benchmarks/) against real-world datasets compared against other
  libraries including the Java ecosystem.
- **XPath 3.1 and XSLT 3.0** - Both compile once and run as often as you need, and XPath's typed variables are checked
  by your editor.
- **The standards around them** - DTDs and validation, namespaces, XML 1.1, XInclude, catalogs, Canonical XML and DOM
  Level 3 Core.
- **Built for real-world data** - Any stream, any chunk size, any encoding, synchronous or asynchronous, from a string
  in memory to gigabytes over the network.
- **Safe by default** - Nothing external is read unless you allow it, and hostile documents hit hard limits.
- **Typed and tested** - Written in TypeScript, with thousands of tests at full coverage, and the W3C conformance suites
  besides.

## The packages

Every package builds on `@exemplarjs/xml` and is released at the same version, so pick the parts you need:

| Package                                                                                | What it adds                                                                                 |
| -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@exemplarjs/xml`](https://www.npmjs.com/package/@exemplarjs/xml)                     | The reader: pull cursor, event objects, async streams, DTDs, entities, resolvers and filters |
| [`@exemplarjs/sax`](https://www.npmjs.com/package/@exemplarjs/sax)                     | SAX: push handlers, lexical and declaration events, and filter chains                        |
| `@exemplarjs/dom`                                                                      | A DOM Level 3 Core tree, with browser-style `DOMParser` and `XMLSerializer`                  |
| [`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm)                     | An XDM 3.1 tree, the data model of XPath, XQuery and XSLT                                    |
| [`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath)                 | An XPath 3.1 processor over XDM trees                                                        |
| [`@exemplarjs/xslt`](https://www.npmjs.com/package/@exemplarjs/xslt)                   | An XSLT 3.0 processor over XDM trees                                                         |
| [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer)               | Stream and event writers, to strings, bytes and web streams                                  |
| [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation)       | Validation against a DTD                                                                     |
| [`@exemplarjs/catalog`](https://www.npmjs.com/package/@exemplarjs/catalog)             | OASIS XML Catalogs 1.1                                                                       |
| [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude)           | XInclude 1.0, with XPointer                                                                  |
| [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical)         | Canonical XML 1.0 and 1.1, and Exclusive Canonicalization                                    |
| [`@exemplarjs/encodings-cjk`](https://www.npmjs.com/package/@exemplarjs/encodings-cjk) | Japanese, Chinese and Korean encodings                                                       |

## This package

`@exemplarjs/dom` is the DOM the JDK's `org.w3c.dom` implements: every node type, entity references and the document
type's entities and notations, attribute types and ID-ness from the DTD, `normalizeDocument()` with `domConfig`, and
base URIs. It passes 1,405 of the 1,532 pages of the W3C DOM Conformance Test Suite; 87 more need XML Schema.
Browser-style `DOMParser` and `XMLSerializer` let code written for browsers run unchanged on Node and Bun.

It is fast and lean: on an Apple M3 Max it builds trees at up to 314 MB/s, from nodes that keep their fields few.

```bash
npm install @exemplarjs/xml @exemplarjs/writer @exemplarjs/dom
```

### Build a tree

`DocumentBuilder` plays the part of JAXP's: it builds from any source, with every option of the factory you give it, so
validation, DTDs, resolvers, catalogs and XInclude all apply.

```ts
import { DocumentBuilder } from '@exemplarjs/dom';
import { XMLInputFactory } from '@exemplarjs/xml';

const builder = new DocumentBuilder(new XMLInputFactory());
const doc = builder.parse('<library xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Dune</dc:title></library>');

for (const title of doc.getElementsByTagNameNS('http://purl.org/dc/elements/1.1/', 'title'))
  console.log(title.textContent);
doc.documentElement?.setAttribute('checked', 'yes');
```

`await builder.parseAsync(stream)` builds from a stream. The builder adds JAXP's `ignoringComments` and
`ignoringElementContentWhitespace`, both off by default. With the factory's `replaceEntityReferences: false`, entity
references stay in the tree as read-only nodes holding their expansion. With its `applyAttributeDefaults: false`, the
tree has none of the DTD's attribute defaults but namespace declarations, and removing an attribute does not bring its
default back.

### Code written for browsers

```ts
import { DOMParser, XMLSerializer } from '@exemplarjs/dom';

const parsed = new DOMParser().parseFromString('<note><to>Ana</to></note>', 'application/xml');
const back = new XMLSerializer().serializeToString(parsed);
```

As in browsers, a document that is not well-formed comes back holding a `parsererror` element instead of throwing. Nodes
have `remove()` beside `removeChild`, and lists answer to `list[i]`, `length`, `item()` and `for...of`.

### Level 3

`doc.normalizeDocument()` does what `doc.domConfig` says: it fixes up namespaces as Appendix B.1 of the recommendation
describes, and, for example, turns CDATA sections into text after `doc.domConfig.setParameter('cdata-sections', false)`.
Where the recommendations leave behavior open, the tree does what the JDK's does.

To write a tree or any part of it, use `writeNode` on a stream writer from `@exemplarjs/writer`.

## See also

- [`@exemplarjs/xml`](https://www.npmjs.com/package/@exemplarjs/xml): The reader: pull cursor, event objects, async
  streams, DTDs, entities, resolvers and filters
- [`@exemplarjs/sax`](https://www.npmjs.com/package/@exemplarjs/sax): SAX: push handlers, lexical and declaration
  events, and filter chains
- [`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm): An XDM 3.1 tree, the data model of XPath, XQuery
  and XSLT
- [`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath): An XPath 3.1 processor over XDM trees
- [`@exemplarjs/xslt`](https://www.npmjs.com/package/@exemplarjs/xslt): An XSLT 3.0 processor over XDM trees
- [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer): Stream and event writers, to strings, bytes
  and web streams
- [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation): Validation against a DTD
- [`@exemplarjs/catalog`](https://www.npmjs.com/package/@exemplarjs/catalog): OASIS XML Catalogs 1.1
- [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude): XInclude 1.0, with XPointer
- [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical): Canonical XML 1.0 and 1.1, and
  Exclusive Canonicalization
- [`@exemplarjs/encodings-cjk`](https://www.npmjs.com/package/@exemplarjs/encodings-cjk): Japanese, Chinese and Korean
  encodings

The [documentation](https://exemplar.l47.net) shows every part at work through common tasks, with a reference for the
details.

## License

Apache License 2.0. The decoding tables derive from Unicode, ICU and WHATWG data, whose licenses and attributions ship
in `THIRD_PARTY_LICENSES`.
