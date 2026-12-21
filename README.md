[![Maintainability Rating](https://sonarcloud.io/api/project_badges/measure?project=exemplarjs_exemplar&metric=sqale_rating)](https://sonarcloud.io/summary/new_code?id=exemplarjs_exemplar)
[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=exemplarjs_exemplar&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=exemplarjs_exemplar)
[![Reliability Rating](https://sonarcloud.io/api/project_badges/measure?project=exemplarjs_exemplar&metric=reliability_rating)](https://sonarcloud.io/summary/new_code?id=exemplarjs_exemplar)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=exemplarjs_exemplar&metric=coverage)](https://sonarcloud.io/summary/new_code?id=exemplarjs_exemplar)

# exemplar

A single, integrated XML ecosystem for JavaScript: pull, push and event readers, DOM and XDM trees, XPath 3.1, XSLT 3.0,
writers, DTD validation, XInclude, catalogs and canonical XML.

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

| Package                                               | What it adds                                                                                 |
| ----------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| [`@exemplarjs/xml`](packages/xml)                     | The reader: pull cursor, event objects, async streams, DTDs, entities, resolvers and filters |
| [`@exemplarjs/sax`](packages/sax)                     | SAX: push handlers, lexical and declaration events, and filter chains                        |
| [`@exemplarjs/dom`](packages/dom)                     | A DOM Level 3 Core tree, with browser-style `DOMParser` and `XMLSerializer`                  |
| [`@exemplarjs/xdm`](packages/xdm)                     | An XDM 3.1 tree, the data model of XPath, XQuery and XSLT                                    |
| [`@exemplarjs/xpath`](packages/xpath)                 | An XPath 3.1 processor over XDM trees                                                        |
| [`@exemplarjs/xslt`](packages/xslt)                   | An XSLT 3.0 processor over XDM trees                                                         |
| [`@exemplarjs/writer`](packages/writer)               | Stream and event writers, to strings, bytes and web streams                                  |
| [`@exemplarjs/validation`](packages/validation)       | Validation against a DTD                                                                     |
| [`@exemplarjs/catalog`](packages/catalog)             | OASIS XML Catalogs 1.1                                                                       |
| [`@exemplarjs/xinclude`](packages/xinclude)           | XInclude 1.0, with XPointer                                                                  |
| [`@exemplarjs/canonical`](packages/canonical)         | Canonical XML 1.0 and 1.1, and Exclusive Canonicalization                                    |
| [`@exemplarjs/encodings-cjk`](packages/encodings-cjk) | Japanese, Chinese and Korean encodings                                                       |

## Documentation

- [Documentation](https://exemplar.l47.net) ([source](https://github.com/exemplarjs/exemplar-docs)): how to use
  exemplar, through common tasks, with a reference for the details.
- [examples](examples): worked examples, from reading a file to processing a large one record at a time, each tested
  against its expected result.

## License

Apache License 2.0; see [LICENSE](LICENSE) and [NOTICE](NOTICE). The decoding tables derive from Unicode, ICU and WHATWG
data, whose licenses and attributions are in [THIRD_PARTY_LICENSES](THIRD_PARTY_LICENSES). Every package ships all
three.
