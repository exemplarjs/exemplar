import { EMPTY_SEQUENCE, XdmDocumentBuilder, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { copyElementAsDocument, ROOT_NODE, SingletonSequence } from '@exemplarjs/xdm/internal';
import { AsyncReaderRequiredError, type ResolvedSource, type Source } from '@exemplarjs/xml';
import {
  absoluteURI,
  fragmentId,
  parseURI,
  splitFragment,
  startsWithDeclaration,
  WHITESPACE_CLASS,
  withoutByteOrderMark,
} from '@exemplarjs/xml/internal';
import { dynamicError, XPathErrorCode, XPathException } from '@/api/xpath-exception';
import { booleanResult, propagatingEmpty } from '@/functions/core/values';
import { type FunctionDefinition, asynchronous } from '@/functions/function-library';
import { definePreparedFunction } from '@/functions/signatures';
import { after, attempt, type Awaitable } from '@/runtime/awaitable';
import type { CallContext } from '@/runtime/dynamic-context';
import { failFromHost, type ResourcePool } from '@/runtime/resources';
import type { CompilerState, CompilerStateKey } from '@/static/compiler-state';
import type { EvaluationContext } from '@/static/static-context';

/** A compiler's own document builder, for evaluations whose resources name none. */
const DOCUMENT_BUILDER: CompilerStateKey<XdmDocumentBuilder> = { make: () => new XdmDocumentBuilder() };

/** The builder a call reads documents with, as `documentBuilder` gives it. */
export function builderOf(context: CallContext, { compilerState }: EvaluationContext): XdmDocumentBuilder {
  return documentBuilder(context.environment.resources, compilerState);
}

/** The builder fn:doc reads with: the one the resources name, or the compiler's own. */
function documentBuilder(resources: ResourcePool, compilerState: CompilerState): XdmDocumentBuilder {
  return resources.options.builder ?? compilerState.get(DOCUMENT_BUILDER);
}

/** Runs a step of reading, raising any error it throws or its promise rejects with as an XPath error with a code, but for the evaluation's own signals. */
export function readingAs<Value>(code: string, messagePrefix: string, read: () => Value): Value {
  return attempt(
    read,
    (value) => value,
    (error) => failFromHost(code, error, messagePrefix)
  ) as Value;
}

/** A document parsed at once, or a promise of it parsed asynchronously when its DTDs or entities come from resolvers that answer with one. */
function parseAwaitable(builder: XdmDocumentBuilder, input: Source): Awaitable<XdmNode> {
  try {
    return builder.parse(input);
  } catch (error) {
    if (error instanceof AsyncReaderRequiredError) return builder.parseAsync(input);
    throw error;
  }
}

/** What the URI resolver supplies for an absolute URI, or undefined; the code given when it cannot be read. */
function suppliedSource(uri: string, code: string, resources: ResourcePool): Awaitable<ResolvedSource | undefined> {
  return readingAs(code, `${uri} cannot be read`, () => resources.source(uri));
}

/** What the URI resolver supplies for an absolute URI; the code given when it cannot be read or no resolver supplies it. */
export function sourceAt(uri: string, code: string, resources: ResourcePool): Awaitable<ResolvedSource> {
  return after(
    suppliedSource(uri, code, resources),
    (source) => source ?? dynamicError(code, `No resolver supplies ${uri}`)
  );
}

/** A URI made absolute against the static base URI; the invalid code for one that is not a URI, FODC0002 for a relative one with no base. */
export function resourceURI(href: string, baseURI: string | undefined, invalidCode: string): string {
  const uri = absoluteURI(href, baseURI);
  if (uri !== undefined) return uri;
  if (parseURI(href) === undefined) return dynamicError(invalidCode, `"${href}" is not a valid URI`);
  return dynamicError(
    XPathErrorCode.RESOURCE_NOT_READ,
    `"${href}" is relative, and there is no static base URI to resolve it against`
  );
}

/** Reads the document an absolute URI names, parsed at once or, when it must wait, later; undefined when the URI resolver supplies none. */
function readDocument(
  uri: string,
  resources: ResourcePool,
  builder: XdmDocumentBuilder
): Awaitable<XdmNode | undefined> {
  return after(suppliedSource(uri, XPathErrorCode.RESOURCE_NOT_READ, resources), (source) => {
    if (source === undefined) return;
    // The document takes the URI asked for, and its base URI is where it was read from.
    const readFrom = source.systemId;
    const moved = readFrom !== undefined && readFrom !== uri;
    const read = moved ? { baseURI: readFrom } : {};
    const input = { ...source, systemId: uri, ...read };
    return readingAs(XPathErrorCode.RESOURCE_NOT_READ, `${uri} is not a well-formed document`, () =>
      parseAwaitable(builder, input)
    );
  });
}

/**
 * The document an absolute URI names, read once in an evaluation; undefined when nothing is given in advance or
 * supplied for it, or its fragment names no element.
 */
function findDocument(
  uri: string,
  resources: ResourcePool,
  builder: XdmDocumentBuilder
): Awaitable<XdmNode | undefined> {
  return resources.answer(`document ${uri}`, () => {
    // A document given in advance is given for its URI as written, a fragment identifier and all.
    const preloaded = resources.options.documents?.get(uri);
    if (preloaded !== undefined) return preloaded;
    const [resource, fragment] = splitFragment(uri);
    if (fragment === undefined) return readDocument(uri, resources, builder);
    const whole = findDocument(resource, resources, builder);
    return fragment === '' ? whole : after(whole, (document) => document && fragmentDocument(document, fragment, uri));
  });
}

/**
 * The document a URI names, read once in an evaluation, so that every call with it gives the same
 * document. For a fragment identifier, a document holding a copy of the element with that ID, as
 * F&O §14.6.1 suggests; FODC0002 when there is no such document or element.
 */
export function documentAt(
  href: string,
  context: CallContext,
  evaluationContext: EvaluationContext
): Awaitable<XdmNode> {
  const uri = resourceURI(href, evaluationContext.baseURI, XPathErrorCode.INVALID_DOCUMENT_URI);
  const { resources } = context.environment;
  const builder = builderOf(context, evaluationContext);
  return after(findDocument(uri, resources, builder), (document) => {
    if (document !== undefined) return document;
    const [resource, fragment] = splitFragment(uri);
    return after(findDocument(resource, resources, builder), (whole) =>
      dynamicError(
        XPathErrorCode.RESOURCE_NOT_READ,
        whole === undefined
          ? `No resolver supplies ${resource}`
          : `${uri} names no element: none has the ID ${fragment}`
      )
    );
  });
}

/**
 * The document an absolute URI names, read as fn:doc reads it in an evaluation of a compiler, once in an evaluation;
 * undefined when nothing is given in advance or supplied for it, or its fragment names no element.
 * FODC0002 for one that cannot be read or is not well-formed.
 */
export function suppliedDocument(
  uri: string,
  resources: ResourcePool,
  compilerState: CompilerState
): Awaitable<XdmNode | undefined> {
  const { documents } = resources.options;
  const [resource] = splitFragment(uri);
  const find = () => findDocument(uri, resources, documentBuilder(resources, compilerState));
  if (documents?.has(uri) === true || documents?.has(resource) === true) return find();
  // A document nothing supplies does not count as read, so a result may be written to its URI.
  return after(suppliedSource(resource, XPathErrorCode.RESOURCE_NOT_READ, resources), (source) =>
    source === undefined ? undefined : find()
  );
}

/**
 * A document holding a copy of the element of a document whose ID a fragment identifier names, its escapes decoded,
 * with the document URI given; undefined when no element has that ID.
 */
export function fragmentDocument(document: XdmNode, fragment: string, uri: string | null): XdmNode | undefined {
  const id = fragmentId(fragment);
  const element = id === undefined ? null : document.elementById(id);
  return element === null ? undefined : XdmNode.of(copyElementAsDocument(element.tree, element.index, uri), ROOT_NODE);
}

/** Whether a read succeeds rather than raising an XPath error, as a value; any other error is raised. */
export function isAvailable(read: () => Awaitable<unknown>): Awaitable<XdmValue> {
  return attempt(
    read,
    () => booleanResult(true),
    (error) => {
      if (error instanceof XPathException) return booleanResult(false);
      throw error;
    }
  );
}

/** A pseudo-attribute's equals sign with any whitespace around it. */
const EQUALS = `${WHITESPACE_CLASS}*=${WHITESPACE_CLASS}*`;

/** A text declaration, which an external parsed entity may begin with: an optional version, then an encoding. */
const TEXT_DECLARATION = new RegExp(
  String.raw`^<\?xml(?:${WHITESPACE_CLASS}+version${EQUALS}(["'])1\.\d+\1)?${WHITESPACE_CLASS}+encoding${EQUALS}` +
    String.raw`(["'])[A-Za-z][\w.-]*\2${WHITESPACE_CLASS}*\?>`
);

/** A fragment's content without its text declaration; FODC0006 when it begins with a declaration that is not one. */
function withoutTextDeclaration(text: string): string {
  if (!startsWithDeclaration(text)) return text;
  const declaration = TEXT_DECLARATION.exec(text);
  if (declaration === null)
    return dynamicError(
      XPathErrorCode.NOT_WELL_FORMED,
      'The fragment begins with an XML declaration that is not a text declaration'
    );
  return text.slice(declaration[0].length);
}

/** A function of `$arg as xs:string?` that parses the string by a builder's step, the base URI the static base URI; FODC0006 when it is not well-formed. */
function defineParseFunction(
  signature: string,
  parse: (text: string, builder: XdmDocumentBuilder, baseURI: string | undefined) => Awaitable<XdmNode>
): FunctionDefinition {
  return definePreparedFunction(signature, (evaluationContext) =>
    propagatingEmpty((text: string, _, context) => {
      const parsed = readingAs(XPathErrorCode.NOT_WELL_FORMED, 'The string is not well-formed XML', () =>
        parse(text, builderOf(context, evaluationContext), evaluationContext.baseURI)
      );
      return after(context.environment.resources.checkAsync(parsed), (document) => new SingletonSequence(document));
    })
  );
}

/** A function of `$uri as xs:string?` that reads the document there; `whenEmpty` when there is no URI. */
function defineDocumentFunction(
  signature: string,
  whenEmpty: XdmValue,
  implementation: (read: () => Awaitable<XdmNode>) => Awaitable<XdmValue>
): FunctionDefinition {
  const definition = definePreparedFunction(signature, (evaluationContext) =>
    propagatingEmpty(
      (href: string, _, context) => implementation(() => documentAt(href, context, evaluationContext)),
      whenEmpty
    )
  );
  return { ...definition, readsResource: 'document' };
}

/** `fn:doc` and `fn:doc-available` (F&O §14.6), and `fn:parse-xml` and `fn:parse-xml-fragment` (§14.8). */
export const DOCUMENT_FUNCTIONS: readonly FunctionDefinition[] = [
  defineDocumentFunction('fn:doc($uri as xs:string?) as document-node()?', EMPTY_SEQUENCE, (read) =>
    after(read(), (document) => new SingletonSequence(document))
  ),
  defineDocumentFunction('fn:doc-available($uri as xs:string?) as xs:boolean', booleanResult(false), isAvailable),
  asynchronous(
    defineParseFunction('fn:parse-xml($arg as xs:string?) as document-node(element(*))?', (xml, builder, baseURI) =>
      parseAwaitable(builder, baseURI === undefined ? xml : { text: xml, baseURI })
    )
  ),
  defineParseFunction('fn:parse-xml-fragment($arg as xs:string?) as document-node()?', (xml, builder, baseURI) =>
    builder.parseFragment(withoutTextDeclaration(withoutByteOrderMark(xml)), baseURI)
  ),
];
