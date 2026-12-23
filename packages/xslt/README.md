# @exemplarjs/xslt

An XSLT 3.0 processor for JavaScript, over XDM trees and the XPath 3.1 processor of `@exemplarjs/xpath`.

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
| `@exemplarjs/xslt`                                                                     | An XSLT 3.0 processor over XDM trees                                                         |
| [`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer)               | Stream and event writers, to strings, bytes and web streams                                  |
| [`@exemplarjs/validation`](https://www.npmjs.com/package/@exemplarjs/validation)       | Validation against a DTD                                                                     |
| [`@exemplarjs/catalog`](https://www.npmjs.com/package/@exemplarjs/catalog)             | OASIS XML Catalogs 1.1                                                                       |
| [`@exemplarjs/xinclude`](https://www.npmjs.com/package/@exemplarjs/xinclude)           | XInclude 1.0, with XPointer                                                                  |
| [`@exemplarjs/canonical`](https://www.npmjs.com/package/@exemplarjs/canonical)         | Canonical XML 1.0 and 1.1, and Exclusive Canonicalization                                    |
| [`@exemplarjs/encodings-cjk`](https://www.npmjs.com/package/@exemplarjs/encodings-cjk) | Japanese, Chinese and Korean encodings                                                       |

## This package

`@exemplarjs/xslt` runs XSLT 3.0 stylesheets over the trees of
[`@exemplarjs/xdm`](https://www.npmjs.com/package/@exemplarjs/xdm), with every expression compiled by
[`@exemplarjs/xpath`](https://www.npmjs.com/package/@exemplarjs/xpath). An `XsltCompiler` compiles a stylesheet once,
and the `XsltExecutable` it gives runs it as often as needed.

```bash
npm install @exemplarjs/xml @exemplarjs/xdm @exemplarjs/xpath @exemplarjs/writer @exemplarjs/xslt
```

### Transform a document

```ts
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { XMLInputFactory } from '@exemplarjs/xml';
import { XsltCompiler } from '@exemplarjs/xslt';

const stylesheet = `<xsl:stylesheet version="3.0" expand-text="yes" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" html-version="5" indent="no"/>
  <xsl:template match="/library">
    <ul><xsl:apply-templates select="book[price > 10]"/></ul>
  </xsl:template>
  <xsl:template match="book"><li>{title}</li></xsl:template>
</xsl:stylesheet>`;
const doc = new XdmDocumentBuilder(new XMLInputFactory()).parse(
  '<library><book><title>Dune</title><price>12</price></book><book><title>Emma</title><price>8</price></book></library>'
);
const executable = new XsltCompiler().compile(stylesheet);
executable.transform(doc); // '<ul><li>Dune</li></ul>'
```

### Results in the shape you need

`transform` gives the result serialized as the stylesheet's `xsl:output` asks, `transformToDocument` gives it as an XDM
tree, and `transformToWriter` writes it to a stream writer of
[`@exemplarjs/writer`](https://www.npmjs.com/package/@exemplarjs/writer). `applyTemplates`, `callTemplate` and
`callFunction` start a run where you choose and give the items it makes. Each has an asynchronous twin, such as
`transformAsync`, which waits for resolvers and external functions that answer with a promise and lets the event loop
run as it works.

A run is given stylesheet parameters, resolvers for `doc()` and the like, a handler for the secondary results
`xsl:result-document` writes, and a listener for `xsl:message`. Functions a stylesheet declares with
`exemplar:external="yes"` are bound to JavaScript functions when it runs. Errors are `XsltException`s with XSLT's
standard codes, such as `XTSE0010`, and the line and column where they arose, when known.

### What it supports

It implements XSLT 3.0's basic level, with every optional feature but schema awareness and streaming: serialization,
backwards compatibility, dynamic evaluation, XPath 3.1 and higher-order functions. That covers templates and modes,
packages, functions, keys, grouping, merging, accumulators, `xsl:try`, maps and arrays, and number and date formatting.
Output is serialized by the XML, XHTML, HTML, text, JSON and adaptive methods, with character maps. Of the tests in the
W3C XSLT 3.0 suite for those features, 10,914 of 10,924 pass, and the other 10 are listed with reasons.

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
