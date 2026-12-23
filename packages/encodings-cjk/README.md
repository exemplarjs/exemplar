# @exemplarjs/encodings-cjk

Japanese, Chinese and Korean encodings for exemplar.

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

| Package                                                                          | What it adds                                                                                 |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@exemplarjs/xml`](https://www.npmjs.com/package/@exemplarjs/xml)               | The reader: pull cursor, event objects, async streams, DTDs, entities, resolvers and filters |
| [`@exemplarjs/sax`](https://www.npmjs.com/package/@exemplarjs/sax)               | SAX: push handlers, lexical and declaration events, and filter chains                        |
| [`@exemplarjs/dom`](https://www.npmjs.com/package/@exemplarjs/dom)               | A DOM Level 3 Core tree, with browser-style `DOMParser` and `XMLSerializer`                  |
| [`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm)               | An XDM 3.1 tree, the data model of XPath, XQuery and XSLT                                    |
| [`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath)           | An XPath 3.1 processor over XDM trees                                                        |
| [`@exemplarjs/xslt`](https://www.npmjs.com/package/@exemplarjs/xslt)             | An XSLT 3.0 processor over XDM trees                                                         |
| [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer)         | Stream and event writers, to strings, bytes and web streams                                  |
| [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation) | Validation against a DTD                                                                     |
| [`@exemplarjs/catalog`](https://www.npmjs.com/package/@exemplarjs/catalog)       | OASIS XML Catalogs 1.1                                                                       |
| [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude)     | XInclude 1.0, with XPointer                                                                  |
| [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical)   | Canonical XML 1.0 and 1.1, and Exclusive Canonicalization                                    |
| `@exemplarjs/encodings-cjk`                                                      | Japanese, Chinese and Korean encodings                                                       |

## This package

`@exemplarjs/encodings-cjk` adds the double-byte and stateful encodings of East Asia to `@exemplarjs/xml`: documents in
them are detected from their XML declaration and decoded in chunks of any size, down to a byte at a time, like any
built-in encoding. The tables load only when you import the package, so readers that never meet these encodings never
pay for them.

| Language | Encodings                                   |
| -------- | ------------------------------------------- |
| Japanese | Shift_JIS, windows-31j, EUC-JP, ISO-2022-JP |
| Chinese  | GBK, GB2312, Big5, Big5-HKSCS               |
| Korean   | EUC-KR                                      |

GB18030, UTF-8, UTF-16, UTF-32 and the single-byte encodings are built into `@exemplarjs/xml` itself.

```bash
npm install @exemplarjs/xml @exemplarjs/encodings-cjk
```

### Register the decoders

```ts
import { cjkDecoders } from '@exemplarjs/encodings-cjk';
import { EventType, XMLInputFactory } from '@exemplarjs/xml';

const xml = new XMLInputFactory({ decoders: cjkDecoders });

// <?xml version="1.0" encoding="Shift_JIS"?><r>日本</r>
const bytes = Uint8Array.from([
  ...new TextEncoder().encode('<?xml version="1.0" encoding="Shift_JIS"?><r>'),
  0x93,
  0xfa,
  0x96,
  0x7b,
  ...new TextEncoder().encode('</r>'),
]);
const reader = xml.createStreamReader(bytes);
while (reader.next() !== EventType.END_DOCUMENT)
  if (reader.eventType() === EventType.CHARACTERS) console.log(reader.text());
```

Bytes that are illegal in their encoding are a fatal error, `ENCODING_INVALID_BYTES`, at the place they occur, as the
XML specification requires.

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
- [`@exemplarjs/catalog`](https://www.npmjs.com/package/@exemplarjs/catalog): OASIS XML Catalogs 1.1
- [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude): XInclude 1.0, with XPointer
- [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical): Canonical XML 1.0 and 1.1, and
  Exclusive Canonicalization

The [documentation](https://exemplar.l47.net) shows every part at work through common tasks, with a reference for the
details.

## License

Apache License 2.0. The decoding tables derive from Unicode, ICU and WHATWG data, whose licenses and attributions ship
in `THIRD_PARTY_LICENSES`.
