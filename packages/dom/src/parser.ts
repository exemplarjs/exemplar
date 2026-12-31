import { StringSink, XMLOutputFactory } from '@exemplarjs/writer';
import { InvalidArgumentError, XMLError, XMLInputFactory } from '@exemplarjs/xml';
import { ErrorFactory, XMLNS_NAMESPACE } from '@exemplarjs/xml/internal';
import { type Document, Element, type Node, Text } from '@/nodes';
import { DocumentBuilder } from './builder.ts';
import { fail } from './names.ts';
import { documentOf } from './nodes/tree.ts';

/** The namespace Firefox puts its `parsererror` element in. */
// eslint-disable-next-line no-clear-text-protocols -- a namespace name, never fetched
export const PARSER_ERROR_NAMESPACE = 'http://www.mozilla.org/newlayout/xml/parsererror.xml';

/** The types `parseFromString` reads as XML. */
const XML_TYPES = new Set(['text/xml', 'application/xml', 'application/xhtml+xml', 'image/svg+xml']);

/** Parses strings into documents as browsers' `DOMParser` does: errors give a `parsererror` document. */
export class DOMParser {
  readonly #builder: DocumentBuilder;

  constructor(factory: XMLInputFactory = new XMLInputFactory()) {
    this.#builder = new DocumentBuilder(factory);
  }

  parseFromString(string: string, type: string): Document {
    if (type === 'text/html') fail('NotSupportedError', 'exemplar parses XML, not HTML');
    if (!XML_TYPES.has(type))
      throw ErrorFactory.create(InvalidArgumentError, `${type} is not a type DOMParser supports`);
    try {
      return this.#builder.parse(String(string));
    } catch (error) {
      const parseError = ErrorFactory.expect(error, XMLError);
      return errorDocument(this.#builder, parseError, String(string));
    }
  }
}

/** A document holding a `parsererror` element that describes the error, as Firefox makes one. */
function errorDocument(builder: DocumentBuilder, error: XMLError, text: string): Document {
  const document = builder.newDocument();
  const root = new Element(document, 'parsererror', PARSER_ERROR_NAMESPACE, 'parsererror');
  const where = `Location: ${error.systemId ?? 'about:blank'}\nLine Number ${error.line}, Column ${error.column}:`;
  root._append(new Text(document, `XML Parsing Error: ${error.description}\n${where}`));
  const line = text.split(/\r\n?|\n/)[error.line - 1];
  if (line !== undefined) {
    const source = new Element(document, 'sourcetext', PARSER_ERROR_NAMESPACE, 'sourcetext');
    const caret = '-'.repeat(Math.max(0, error.column - 1));
    source._append(new Text(document, `${line}\n${caret}^`));
    root._append(source);
  }
  const xmlns = document.createAttributeNS(XMLNS_NAMESPACE, 'xmlns');
  xmlns.value = PARSER_ERROR_NAMESPACE;
  root.setAttributeNodeNS(xmlns);
  document._append(root);
  return document;
}

const OUTPUT_OPTIONS = { omitXMLDeclaration: true, checkWellFormedness: false } as const;
const OUTPUT_FACTORY_XML_10 = new XMLOutputFactory(OUTPUT_OPTIONS);
const OUTPUT_FACTORY_XML_11 = new XMLOutputFactory({ ...OUTPUT_OPTIONS, version: '1.1' });
/** A C1 control or LS left unescaped, as in a comment, which XML 1.0 reads as it is but XML 1.1 refuses or changes. */
const C1_CONTROL_OR_LINE_SEPARATOR = /[\u007F-\u009F\u2028]/;

/**
 * Serializes nodes to strings as browsers' `XMLSerializer` does. An XML 1.1 document starts with
 * `<?xml version="1.1"?>`, unless it holds literal characters that only XML 1.0 reads as they are.
 */
export class XMLSerializer {
  serializeToString(node: Node): string {
    const sink = new StringSink();
    const document = documentOf(node);
    const version11 = document?.xmlVersion === '1.1';
    const writer = (version11 ? OUTPUT_FACTORY_XML_11 : OUTPUT_FACTORY_XML_10).createStreamWriter(sink);
    writer.writeNode(node);
    writer.flush();
    const text = sink.toString();
    const declaresVersion = version11 && node === document && !C1_CONTROL_OR_LINE_SEPARATOR.test(text);
    return declaresVersion ? `<?xml version="1.1"?>${text}` : text;
  }
}
