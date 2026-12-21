import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { documentedExamples, type ExpectedExample, runExample } from '@exemplarjs/test-support/documented-examples';
import { XdmDocumentBuilder } from '@exemplarjs/xdm';
import { regexFunctions } from '@/groups/regex';
import { collectionMap, itemsToJS, XPathCompiler, XPathException } from '@/index';
import { XPathCompiler as LeanXPathCompiler } from '@/lean';

const compiler = new XPathCompiler();
const BOOKS_TEXT = `<books xmlns:dc="http://purl.org/dc/elements/1.1/">
  <book><title>Dune</title><dc:title>Dune</dc:title><price>12.5</price></book>
  <book><title>Emma</title><dc:title>Emma</dc:title><price>8</price></book></books>`;
const doc = new XdmDocumentBuilder().parse(BOOKS_TEXT);

/** Stands for the resolver factories the examples call: creates a resolver that returns the books document for any URI. */
const createBooksResolver = () => ({ resolve: () => ({ text: BOOKS_TEXT }) });

/** What each example is run with, and what its lines that state a result, and those it logs, give. */
const EXPECTED: Readonly<Record<string, ExpectedExample>> = {
  itemsToJS: {
    scope: { itemsToJS, executable: { callFunction: () => compiler.compile('12.5, 8').evaluate() } },
    results: [[12.5, 8]],
  },
  DecimalFormatProperties: { scope: { XPathCompiler } },
  ResourceOptions: {
    scope: { executable: compiler.compile('doc("http://example.com/books.xml")'), fileResolver: createBooksResolver },
  },
  EvaluationListener: {
    scope: { doc, executable: compiler.compile('trace(1, "one")'), itemsToJS, log: { debug: () => undefined } },
  },
  EvaluationOptions: { scope: { doc, executable: compiler.compile('$min + 1', { variables: ['min'] }) } },
  XPathCompiler: { scope: { XPathCompiler, doc }, logged: ['Dune'] },
  XPathException: {
    scope: { XPathCompiler, XPathException },
    logged: ['XPST0008 The variable $chep is not declared {"line":1,"column":7,"offset":6,"endOffset":11}'],
  },
  XPathExecutable: { scope: { XPathCompiler, doc, fetchResolver: createBooksResolver }, results: [['Dune']] },
  collectionMap: { scope: { collectionMap } },
  directoryCollections: {
    scope: {
      compiler,
      root: '/data',
      directoryCollections: () => collectionMap({ 'file:///data/books/': ['file:///data/books/a.xml'] }),
      fileResolver: createBooksResolver,
    },
  },
};

/** What the examples of the lean entry point are run with: it exports another class of the same name. */
const LEAN_SCOPES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  XPathCompiler: { XPathCompiler: LeanXPathCompiler, regexFunctions },
  FunctionGroup: { XPathCompiler: LeanXPathCompiler, regexFunctions },
};

/** The directory of the package's sources. */
const SOURCES = path.join(import.meta.dirname, '../../src');

describe('the examples in the documentation of the API', () => {
  const examples = documentedExamples(SOURCES, ['api/*.ts', 'resolvers/*.ts']);

  it('are all listed in EXPECTED', () => {
    expect([...examples.keys()].toSorted()).toEqual(Object.keys(EXPECTED).toSorted());
  });

  it.each([...examples])('runs the example of %s and checks its results', async (name, code) => {
    const { scope = {}, results = [], logged = [] } = EXPECTED[name] ?? {};
    expect(await runExample(code, scope)).toEqual({ results, logged });
  });
});

describe('the examples in the documentation of the lean entry point', () => {
  const examples = documentedExamples(SOURCES, ['lean.ts', 'functions/function-group.ts']);

  it('are all listed in LEAN_SCOPES', () => {
    expect([...examples.keys()].toSorted()).toEqual(Object.keys(LEAN_SCOPES).toSorted());
  });

  it.each([...examples])('runs the example of %s', async (name, code) => {
    await expect(runExample(code, LEAN_SCOPES[name] ?? {})).resolves.toMatchObject({ logged: [] });
  });
});
