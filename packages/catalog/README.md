# @exemplarjs/catalog

OASIS XML Catalogs 1.1 for JavaScript: resolve DTDs, entities and XInclude targets to local copies, so documents read
offline and fast.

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
| [`@exemplarjs/dom`](https://www.npmjs.com/package/@exemplarjs/dom)                     | A DOM Level 3 Core tree, with browser-style `DOMParser` and `XMLSerializer`                  |
| [`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm)                     | An XDM 3.1 tree, the data model of XPath, XQuery and XSLT                                    |
| [`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath)                 | An XPath 3.1 processor over XDM trees                                                        |
| [`@exemplarjs/xslt`](https://www.npmjs.com/package/@exemplarjs/xslt)                   | An XSLT 3.0 processor over XDM trees                                                         |
| [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer)               | Stream and event writers, to strings, bytes and web streams                                  |
| [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation)       | Validation against a DTD                                                                     |
| `@exemplarjs/catalog`                                                                  | OASIS XML Catalogs 1.1                                                                       |
| [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude)           | XInclude 1.0, with XPointer                                                                  |
| [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical)         | Canonical XML 1.0 and 1.1, and Exclusive Canonicalization                                    |
| [`@exemplarjs/encodings-cjk`](https://www.npmjs.com/package/@exemplarjs/encodings-cjk) | Japanese, Chinese and Korean encodings                                                       |

## This package

`@exemplarjs/catalog` maps public and system identifiers and URIs to local copies, so documents that name DTDs and
entities on the web read from your disk instead, offline and fast. It implements every entry type of OASIS XML Catalogs
1.1 and follows `javax.xml.catalog`'s configuration, and the differential tests compare it with the JDK on every entry
type and matching rule.

exemplar is the only pure-JavaScript XML library with XML Catalogs.

```bash
npm install @exemplarjs/xml @exemplarjs/catalog
```

### Use a catalog

```ts
import { catalogResolver } from '@exemplarjs/catalog';
import { EventType, XMLInputFactory } from '@exemplarjs/xml';

const catalogs: Record<string, string> = {
  'file:///opt/schemas/catalog.xml': `<catalog xmlns="urn:oasis:names:tc:entity:xmlns:xml:catalog">
    <public publicId="-//ACME//DTD Order//EN" uri="order.dtd"/>
  </catalog>`,
  'file:///opt/schemas/order.dtd': '<!ENTITY shop "ACME Tea">',
};

const xml = new XMLInputFactory({
  accessExternalDTD: ['file'],
  catalog: catalogResolver({
    files: ['file:///opt/schemas/catalog.xml'],
    read: (uri) => (catalogs[uri] === undefined ? undefined : { systemId: uri, text: catalogs[uri] }),
  }),
});

const reader = xml.createStreamReader(
  '<!DOCTYPE order PUBLIC "-//ACME//DTD Order//EN" "http://acme.example/order.dtd"><order>&shop;</order>'
);
while (reader.next() !== EventType.END_DOCUMENT)
  if (reader.eventType() === EventType.CHARACTERS) console.log(reader.text()); // ACME Tea
```

On Node and Bun the catalog reads local `file:` URIs itself, so `read` is needed only elsewhere, or to serve catalogs
from memory as above. The access lists apply to the URI the catalog maps to, so a catalog that maps `http:` identifiers
to `file:` copies needs only `'file'`.

### Everything the specification has

- `public`, `system`, `rewriteSystem`, `systemSuffix`, `delegatePublic` and `delegateSystem` for DTDs and entities;
- `uri`, `rewriteURI`, `uriSuffix` and `delegateURI` for XInclude targets and other URIs;
- `nextCatalog`, `group`, `prefer`, `xml:base` and `urn:publicid:` unwrapping.

`files`, `prefer`, `defer` and `resolution` follow `javax.xml.catalog`: under the default `resolution: 'strict'` an
identifier the catalog doesn't know is an error, `'continue'` carries on as if there were no catalog, and `'ignore'`
resolves an entity to empty content. The catalog is asked after your own resolvers, as in the JDK, and serves validation
in `@exemplarjs/validation` and inclusions in `@exemplarjs/xinclude` alike.

## See also

- [`@exemplarjs/xml`](https://www.npmjs.com/package/@exemplarjs/xml): The reader: pull cursor, event objects, async
  streams, DTDs, entities, resolvers and filters
- [`@exemplarjs/sax`](https://www.npmjs.com/package/@exemplarjs/sax): SAX: push handlers, lexical and declaration
  events, and filter chains
- [`@exemplarjs/dom`](https://www.npmjs.com/package/@exemplarjs/dom): A DOM Level 3 Core tree, with browser-style
  `DOMParser` and `XMLSerializer`
- [`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm): An XDM 3.1 tree, the data model of XPath, XQuery
  and XSLT
- [`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath): An XPath 3.1 processor over XDM trees
- [`@exemplarjs/xslt`](https://www.npmjs.com/package/@exemplarjs/xslt): An XSLT 3.0 processor over XDM trees
- [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer): Stream and event writers, to strings, bytes
  and web streams
- [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation): Validation against a DTD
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
