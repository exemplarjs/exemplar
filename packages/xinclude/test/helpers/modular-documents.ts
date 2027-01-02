import { fc } from '@fast-check/vitest';
import { MAIN, XI } from '@test/helpers/xinclude';

/** An element, or a node in its content, as the generator models it; each `base` is an xml:base. */
type ContentNode = ElementNode | TextNode | EntityNode | IncludeNode | FallbackNode;

interface ElementNode {
  readonly kind: 'element';
  readonly base: string | undefined;
  readonly content: readonly ContentNode[];
}

interface TextNode {
  readonly kind: 'text';
  readonly text: string;
  readonly cdata: boolean;
}

/** Two references to an entity, the second one in an element with another base URI. */
interface EntityNode {
  readonly kind: 'entity';
  /** The folder an external entity is in, from the document that declares it; undefined for an internal one. */
  readonly folder: string | undefined;
  readonly content: readonly ContentNode[];
}

interface IncludeNode {
  readonly kind: 'include';
  readonly base: string | undefined;
  /** The folder the included document is in, from the xi:include. */
  readonly folder: string;
  readonly root: ElementNode;
  readonly hasFallback: boolean;
}

/** An xi:include of a document that does not exist, with a fallback. */
interface FallbackNode {
  readonly kind: 'fallback';
  readonly base: string | undefined;
  readonly fallbackBase: string | undefined;
  readonly content: readonly ContentNode[];
}

/** Where a node is read: what relative references there resolve against, and what its elements have in the result. */
interface ReadContext {
  readonly sourceBase: string;
  readonly resultBase: string;
  readonly documentURI: string;
}

/** The files a document is read from, and the text and the base URI of each element it then has. */
interface TestCase {
  readonly fixupBaseURIs: boolean;
  readonly files: Record<string, string>;
  readonly bases: string[];
  text: string;
}

/** A node written as XML, and how reading it in a context adds to the test case. */
interface Written {
  readonly xml: string;
  readonly readIn: (context: ReadContext, testCase: TestCase) => void;
}

/** What the nodes of one document share: its entity declarations, and a count of all the files. */
interface Scope {
  readonly declarations: string[];
  readonly files: { count: number };
}

/** A base URI with an xml:base resolved against it. */
function resolved(base: string | undefined, outer: string): string {
  return base === undefined ? outer : new URL(base, outer).href;
}

function baseAttribute(base: string | undefined): string {
  return base === undefined ? '' : ` xml:base="${base}"`;
}

/** Writes the nodes in an element, an entity or a fallback, adding the entities they use to the document’s. */
function writeContent(content: readonly ContentNode[], scope: Scope): Written {
  const nodes = content.map((node) => writeNode(node, scope));
  return {
    xml: nodes.map(({ xml }) => xml).join(''),
    readIn: (context, testCase) => {
      for (const node of nodes) node.readIn(context, testCase);
    },
  };
}

function writeNode(node: ContentNode, scope: Scope): Written {
  switch (node.kind) {
    case 'element': {
      return writeElement(node, scope);
    }
    case 'text': {
      return {
        xml: node.cdata ? `<![CDATA[${node.text}]]>` : node.text,
        readIn: (_context, testCase) => {
          testCase.text += node.text;
        },
      };
    }
    case 'entity': {
      return writeEntity(node, scope);
    }
    case 'include': {
      return writeInclude(node, scope);
    }
    case 'fallback': {
      return writeFallback(node, scope);
    }
  }
}

function writeElement({ base, content }: ElementNode, scope: Scope, namespaces = ''): Written {
  const { xml, readIn } = writeContent(content, scope);
  return {
    xml: `<e${namespaces}${baseAttribute(base)}>${xml}</e>`,
    readIn: (context, testCase) => {
      const resultBase = resolved(base, context.resultBase);
      testCase.bases.push(`e ${resultBase}`);
      readIn({ ...context, sourceBase: resolved(base, context.sourceBase), resultBase }, testCase);
    },
  };
}

/** Writes references to an entity; what an external one holds has its URI as the base URI (XML Base §4.2). */
function writeEntity({ folder, content }: EntityNode, scope: Scope): Written {
  const { declarations, files } = scope;
  const name = `n${declarations.length}`;
  const index = declarations.push('') - 1;
  const { xml, readIn } = writeContent(content, scope);
  const systemId = folder === undefined ? undefined : `${folder}${++files.count}.ent`;
  declarations[index] =
    systemId === undefined ? `<!ENTITY ${name} '${xml}'>` : `<!ENTITY ${name} SYSTEM "${systemId}">`;
  const reference: Written = {
    xml: `&${name};`,
    readIn: (context, testCase) => {
      if (systemId === undefined) {
        readIn(context, testCase);
        return;
      }
      const uri = new URL(systemId, context.documentURI).href;
      testCase.files[uri] = xml;
      readIn({ ...context, sourceBase: uri, resultBase: uri }, testCase);
    },
  };
  return {
    xml: `${reference.xml}<e xml:base="again/">${reference.xml}</e>`,
    readIn: (context, testCase) => {
      reference.readIn(context, testCase);
      const resultBase = resolved('again/', context.resultBase);
      testCase.bases.push(`e ${resultBase}`);
      reference.readIn({ ...context, sourceBase: resolved('again/', context.sourceBase), resultBase }, testCase);
    },
  };
}

/** Writes a document of its own, whose entities have the names of those of any other. */
function writeDocument(root: ElementNode, files: Scope['files']): Written {
  const declarations: string[] = [];
  const { xml, readIn } = writeElement(root, { declarations, files }, ` ${XI}`);
  return { xml: `<!DOCTYPE e [${declarations.join('')}]>${xml}`, readIn };
}

/** Writes an xi:include; the fix-ups keep the base URIs of what it brings in (XInclude §4.5.5). */
function writeInclude({ base, folder, root, hasFallback }: IncludeNode, { files }: Scope): Written {
  const href = `${folder}${++files.count}.xml`;
  const { xml, readIn } = writeDocument(root, files);
  const fallback = hasFallback ? '<xi:fallback>unused<e/></xi:fallback>' : '';
  return {
    xml: `<xi:include${baseAttribute(base)} href="${href}">${fallback}</xi:include>`,
    readIn: (context, testCase) => {
      const uri = new URL(href, resolved(base, context.sourceBase)).href;
      testCase.files[uri] = xml;
      const resultBase = testCase.fixupBaseURIs ? uri : context.resultBase;
      readIn({ sourceBase: uri, resultBase, documentURI: uri }, testCase);
    },
  };
}

function writeFallback({ base, fallbackBase, content }: FallbackNode, scope: Scope): Written {
  const { xml, readIn } = writeContent(content, scope);
  return {
    xml:
      `<xi:include${baseAttribute(base)} href="missing.xml">` +
      `<xi:fallback${baseAttribute(fallbackBase)}>${xml}</xi:fallback></xi:include>`,
    readIn: (context, testCase) => {
      const sourceBase = resolved(fallbackBase, resolved(base, context.sourceBase));
      const resultBase = testCase.fixupBaseURIs ? sourceBase : context.resultBase;
      readIn({ ...context, sourceBase, resultBase }, testCase);
    },
  };
}

const base = fc.option(fc.constantFrom('b/', 'c/d/', '../', 'http://example.org/x/'), { nil: undefined });
const folder = fc.constantFrom('', 'p/', 'q/r/');

const elementNode = fc.letrec<{ node: ContentNode; element: ElementNode }>((tie) => {
  const content = fc.array(tie('node'), { maxLength: 3 });
  return {
    element: fc.record({ kind: fc.constant('element' as const), base, content }),
    node: fc.oneof(
      { depthSize: 'small', withCrossShrink: true },
      fc.record({ kind: fc.constant('text' as const), text: fc.constantFrom('t', ' ', 'u v'), cdata: fc.boolean() }),
      tie('element'),
      fc.record({ kind: fc.constant('entity' as const), folder: fc.option(folder, { nil: undefined }), content }),
      fc.record({
        kind: fc.constant('include' as const),
        base,
        folder,
        root: tie('element'),
        hasFallback: fc.boolean(),
      }),
      fc.record({ kind: fc.constant('fallback' as const), base, fallbackBase: base, content })
    ),
  };
}).element;

/** Random documents, read from MAIN, of entities, inclusions and fallbacks in one another, with what reading them gives. */
export const modularDocuments = fc.tuple(elementNode, fc.boolean()).map(([root, fixupBaseURIs]) => {
  const { xml, readIn } = writeDocument(root, { count: 0 });
  const testCase: TestCase = { fixupBaseURIs, files: {}, bases: [], text: '' };
  readIn({ sourceBase: MAIN, resultBase: MAIN, documentURI: MAIN }, testCase);
  return { main: xml, ...testCase };
});
