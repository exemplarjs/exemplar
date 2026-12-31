import { describe, expect, it } from 'vitest';
import { XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { type URIResolver, XMLInputFactory } from '@exemplarjs/xml';
import { suppliedDocument } from '@/functions/documents/documents';
import { type EvaluationOptions, XPathCompiler } from '@/index';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import { ResourcePool } from '@/runtime/resources';
import { CompilerState } from '@/static/compiler-state';
import { codeOf, parse } from '../../helpers/evaluate.ts';
import { createEvaluationOptions, resolverOf } from '../../helpers/resources.ts';

const BASE = 'http://example.org/data/';
const compiler = new XPathCompiler({ baseURI: BASE });

/** Evaluates an expression with options, giving each item's string value. */
function strings(expression: string, options: EvaluationOptions = {}): string[] {
  return compiler.compile(expression).evaluateStrings(null, options);
}

/** The code of the error an expression raises with options. */
const errorCode = (expression: string, options: EvaluationOptions = {}): string | undefined =>
  codeOf(() => compiler.compile(expression).evaluate(null, options));

const books = resolverOf({
  [`${BASE}books.xml`]: '<books><book>Dune</book><book>Emma</book></books>',
  [`${BASE}moved.xml`]: { text: '<moved/>', systemId: 'http://example.org/elsewhere/moved.xml' },
  [`${BASE}broken.xml`]: '<books>',
});

/** The code of the error an expression raises when compiled with no static base URI. */
const errorCodeWithoutBase = (expression: string): string | undefined =>
  codeOf(() => new XPathCompiler().compile(expression).evaluate(null, createEvaluationOptions(books)));

/** A resolver that fails on every URI it is asked for. */
const refusing: URIResolver = {
  resolve(): never {
    throw new Error('refused');
  },
};

describe('doc', () => {
  it('reads a document through the URI resolver, its URI made absolute against the static base URI', () => {
    expect(strings('doc("books.xml")//book', createEvaluationOptions(books))).toEqual(['Dune', 'Emma']);
    expect(strings(`doc("${BASE}books.xml")/books/book[2]`, createEvaluationOptions(books))).toEqual(['Emma']);
  });

  it('reads a document once in an evaluation, so that every call gives the same document', () => {
    const resolver = resolverOf({ [`${BASE}books.xml`]: '<books/>' });
    expect(strings('doc("books.xml") is doc("./books.xml")', createEvaluationOptions(resolver))).toEqual(['true']);
    expect(resolver.asked).toEqual([`${BASE}books.xml`]);
  });

  it('gives the document the URI asked for, and the base URI it was read from', () => {
    expect(
      strings('document-uri(doc("moved.xml")), base-uri(doc("moved.xml"))', createEvaluationOptions(books))
    ).toEqual([`${BASE}moved.xml`, 'http://example.org/elsewhere/moved.xml']);
  });

  it('gives a preloaded document without asking the resolver', () => {
    const preloaded = parse('<preloaded/>');
    const documents = new Map<string, XdmNode>([[`${BASE}p.xml`, preloaded]]);
    expect(strings('name(doc("p.xml")/*)', { resources: { documents } })).toEqual(['preloaded']);
  });

  it('reads documents with the builder the resources name, and its factory settings', () => {
    const builder = new XdmDocumentBuilder(new XMLInputFactory({ disallowDoctype: true }));
    const resolver = resolverOf({ [`${BASE}dtd.xml`]: '<!DOCTYPE a><a/>' });
    expect(errorCode('doc("dtd.xml")', { resources: { uriResolver: resolver, builder } })).toBe('FODC0002');
    expect(strings('name(doc("dtd.xml")/*)', createEvaluationOptions(resolver))).toEqual(['a']);
  });

  it('gives the empty sequence for the empty sequence', () => {
    expect(strings('count(doc(()))')).toEqual(['0']);
  });

  it('raises FODC0005 for a URI that is not valid', () => {
    expect(errorCode('doc("%zz")', createEvaluationOptions(books))).toBe('FODC0005');
    expect(errorCodeWithoutBase('doc("%zz")')).toBe('FODC0005');
  });

  it('raises FODC0002 for a relative URI with no static base URI to resolve it against', () => {
    expect(errorCodeWithoutBase('doc("relative.xml")')).toBe('FODC0002');
    expect(errorCodeWithoutBase('collection("relative")')).toBe('FODC0002');
  });

  it('raises FODC0002 for a document no resolver supplies, one not well-formed, or one the resolver fails on', () => {
    expect(errorCode('doc("books.xml")')).toBe('FODC0002');
    expect(errorCode('doc("missing.xml")', createEvaluationOptions(books))).toBe('FODC0002');
    expect(errorCode('doc("broken.xml")', createEvaluationOptions(books))).toBe('FODC0002');
    expect(errorCode('doc("books.xml")', createEvaluationOptions(refusing))).toBe('FODC0002');
    const throwingText = {
      resolve: () => {
        // oxlint-disable-next-line typescript/only-throw-error -- a resolver may throw anything
        throw 'refused';
      },
    };
    expect(errorCode('doc("books.xml")', createEvaluationOptions(throwingText))).toBe('FODC0002');
  });

  it('raises a TypeError for a resolver that returns a promise, which only the asynchronous methods await', () => {
    const asyncResolver = resolverOf({ [`${BASE}books.xml`]: '<books/>' }, ASYNC);
    expect(() => compiler.compile('doc("books.xml")').evaluate(null, createEvaluationOptions(asyncResolver))).toThrow(
      TypeError
    );
  });
});

describe("doc with a fragment identifier (exemplar's choice, as F&O §14.6.1 suggests)", () => {
  const ids = resolverOf({
    [`${BASE}ids.xml`]:
      '<r xmlns:p="urn:p" xml:base="sub/"><s xml:id="first">one</s><s xml:id="second" p:a="x">two</s><s xml:id="café">three</s></r>',
  });

  it('gives a document whose only child is a copy of the element with that ID, the same one each time', () => {
    const expression = `let $d := doc("ids.xml#second") return (name($d/*), count($d/node()), string($d),
      $d/* is doc("ids.xml")//s[2], document-uri($d), $d is doc("ids.xml#second"))`;
    expect(strings(expression, createEvaluationOptions(ids))).toEqual([
      's',
      '1',
      'two',
      'false',
      `${BASE}ids.xml#second`,
      'true',
    ]);
  });

  it('decodes the percent-escapes in a fragment identifier (RFC 3986 §2.1)', () => {
    expect(strings('doc("ids.xml#caf%C3%A9")', createEvaluationOptions(ids))).toEqual(['three']);
    expect(errorCode('doc("ids.xml#caf%C3")', createEvaluationOptions(ids))).toBe('FODC0002');
  });

  it('gives a document given in advance under the URI with the fragment identifier', () => {
    const documents = new Map<string, XdmNode>([[`${BASE}p.xml#x`, parse('<preloaded/>')]]);
    expect(strings('name(doc("p.xml#x")/*)', { resources: { documents } })).toEqual(['preloaded']);
  });

  it('gives the whole document for an empty fragment identifier', () => {
    expect(strings('doc("ids.xml#") is doc("ids.xml")', createEvaluationOptions(ids))).toEqual(['true']);
  });

  it('raises FODC0002 for a fragment identifier no element has as its ID, for which doc-available gives false', () => {
    expect(errorCode('doc("ids.xml#none")', createEvaluationOptions(ids))).toBe('FODC0002');
    expect(
      strings('doc-available("ids.xml#none"), doc-available("ids.xml#second")', createEvaluationOptions(ids))
    ).toEqual(['false', 'true']);
  });
});

describe('doc-available', () => {
  it('tells whether doc would give a document', () => {
    expect(strings('doc-available("books.xml"), doc-available("missing.xml")', createEvaluationOptions(books))).toEqual(
      ['true', 'false']
    );
    expect(
      strings('doc-available("broken.xml"), doc-available("%zz"), doc-available(())', createEvaluationOptions(books))
    ).toEqual(['false', 'false', 'false']);
  });

  it('agrees with doc for the rest of the evaluation', () => {
    expect(strings('doc-available("books.xml") and exists(doc("books.xml"))', createEvaluationOptions(books))).toEqual([
      'true',
    ]);
  });

  it('passes on the TypeError for a promise rather than answering false', () => {
    const asyncResolver = resolverOf({ [`${BASE}books.xml`]: '<books/>' }, ASYNC);
    expect(() =>
      compiler.compile('doc-available("books.xml")').evaluate(null, createEvaluationOptions(asyncResolver))
    ).toThrow(TypeError);
  });
});

describe('parse-xml', () => {
  it('parses a string as a document, whose base URI is the static base URI and which has no document URI', () => {
    expect(strings('parse-xml("<a><b>x</b></a>")/a/b')).toEqual(['x']);
    expect(strings('base-uri(parse-xml("<a/>")), empty(document-uri(parse-xml("<a/>")))')).toEqual([BASE, 'true']);
    expect(new XPathCompiler().compile('base-uri(parse-xml("<a/>"))').evaluateStrings()).toEqual([]);
  });

  it('gives the empty sequence for the empty sequence, and raises FODC0006 for a string that is not well-formed', () => {
    expect(strings('count(parse-xml(()))')).toEqual(['0']);
    expect(errorCode('parse-xml("<a>")')).toBe('FODC0006');
    expect(errorCode('parse-xml("text")')).toBe('FODC0006');
  });
});

describe('parse-xml-fragment', () => {
  it('parses a string as the content of an element, into a document of its nodes', () => {
    expect(strings('count(parse-xml-fragment("one<a/>two<b/>")/node())')).toEqual(['4']);
    expect(strings('string(parse-xml-fragment("one<a>two</a>"))')).toEqual(['onetwo']);
    expect(strings('count(parse-xml-fragment("")/node()), base-uri(parse-xml-fragment("x"))')).toEqual(['0', BASE]);
  });

  it('leaves out a text declaration, but not a processing instruction whose name begins with xml', () => {
    expect(strings(`parse-xml-fragment('<?xml encoding="utf-8"?><a/>')/*/name()`)).toEqual(['a']);
    expect(strings(`parse-xml-fragment("<?xml version='1.0' encoding='utf-8' ?>x")`)).toEqual(['x']);
    expect(strings(`parse-xml-fragment('<?xml-stylesheet href="s"?><a/>')/processing-instruction()/name()`)).toEqual([
      'xml-stylesheet',
    ]);
  });

  it('raises FODC0006 for a declaration that is not a text declaration, or content that is not well-formed', () => {
    expect(errorCode(`parse-xml-fragment('<?xml version="1.0"?><a/>')`)).toBe('FODC0006');
    expect(errorCode(`parse-xml-fragment('<?xml encoding="utf-8" standalone="yes"?><a/>')`)).toBe('FODC0006');
    expect(errorCode(`parse-xml-fragment('<a>')`)).toBe('FODC0006');
    expect(errorCode(`parse-xml-fragment('<!DOCTYPE a><a/>')`)).toBe('FODC0006');
    expect(strings('count(parse-xml-fragment(()))')).toEqual(['0']);
  });

  it('leaves out one byte order mark at the start, as parse-xml does (XML §4.3.3)', () => {
    expect(strings('string(parse-xml("\uFEFF<a>x</a>"))')).toEqual(['x']);
    expect(strings('string(parse-xml-fragment("\uFEFFx\uFEFF"))')).toEqual(['x\uFEFF']);
    expect(strings('string(parse-xml-fragment("\uFEFF\uFEFFx"))')).toEqual(['\uFEFFx']);
    expect(strings(`string(parse-xml-fragment('\uFEFF<?xml encoding="utf-8"?>\uFEFFx'))`)).toEqual(['\uFEFFx']);
  });
});

describe('parse-xml reading a DTD through a resolver that answers with a promise', () => {
  it('awaits the DTD in evaluateAsync, and raises a TypeError in evaluate', async () => {
    const entityResolver = { resolveEntity: () => Promise.resolve({ text: '<!ENTITY e "from the DTD">' }) };
    const builder = new XdmDocumentBuilder(new XMLInputFactory({ entityResolver, accessExternalDTD: ['all'] }));
    const text = new XPathCompiler({ baseURI: 'http://example.com/' }).compile(
      `string(parse-xml('<!DOCTYPE a SYSTEM "a.dtd"><a>&e;</a>'))`
    );
    expect(await text.evaluateStringAsync(null, { resources: { builder } })).toBe('from the DTD');
    expect(() => text.evaluateString(null, { resources: { builder } })).toThrow(TypeError);
  });
});

describe('suppliedDocument, as a host reads a document fn:doc would read', () => {
  const preloaded = parse('<r><e xml:id="a"/></r>', `${BASE}given.xml`);
  /** The resources of an evaluation, with documents given in advance and a resolver over others. */
  const poolOf = (resolver: URIResolver = books): ResourcePool =>
    new ResourcePool({ documents: new Map([[`${BASE}given.xml`, preloaded]]), uriResolver: resolver }, SYNCHRONOUS);
  /** The local name of the element of the document a URI gives, or undefined for no document. */
  const nameAt = (uri: string, pool = poolOf()): string | undefined => {
    const document = suppliedDocument(uri, pool, new CompilerState()) as XdmNode | undefined;
    return document?.children()[0]?.nodeName?.localName;
  };

  it('gives a document given in advance, or one holding a copy of the element its fragment names', () => {
    expect(suppliedDocument(`${BASE}given.xml`, poolOf(), new CompilerState())).toBe(preloaded);
    expect(nameAt(`${BASE}given.xml#a`)).toBe('e');
    expect(nameAt(`${BASE}given.xml#`)).toBe('r');
  });

  it('reads a document the resolver supplies, once in an evaluation', () => {
    const pool = poolOf();
    const state = new CompilerState();
    const first = suppliedDocument(`${BASE}books.xml`, pool, state) as XdmNode;
    expect(first.children()[0]?.nodeName?.localName).toBe('books');
    expect(suppliedDocument(`${BASE}books.xml`, pool, state)).toBe(first);
  });

  it('gives nothing where no resolver supplies the document, or its fragment names no element', () => {
    expect(nameAt(`${BASE}none.xml`)).toBeUndefined();
    expect(nameAt(`${BASE}given.xml#none`)).toBeUndefined();
  });

  it('raises FODC0002 for a document the resolver cannot read', () => {
    expect(() => suppliedDocument(`${BASE}books.xml`, poolOf(refusing), new CompilerState())).toThrow(
      expect.objectContaining({ code: 'FODC0002' })
    );
  });
});
