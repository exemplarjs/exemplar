import { NodeKind, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { type URIResolver, XMLInputFactory } from '@exemplarjs/xml';
import {
  type TransformListener,
  type TransformOptions,
  XsltCompiler,
  type XsltExecutable,
  type XsltCompilerOptions,
  type XsltException,
  type XsltMessage,
} from '@/index';

const builder = new XdmDocumentBuilder(new XMLInputFactory());

/** The base URI of the documents and modules tests supply. */
export const BASE_URI = 'http://example.com/';

/** An accumulator `n` that counts elements. */
export const COUNTING_ACCUMULATOR = `<xsl:accumulator name="n" initial-value="0"><xsl:accumulator-rule match="*" select="$value + 1"/></xsl:accumulator>`;

/** A document parsed from text, as read from `systemId`. */
export function parse(xml: string, systemId = `${BASE_URI}source.xml`): XdmNode {
  return builder.parse({ text: xml, systemId });
}

/** The element `a` among the children of a document's element. */
export function elementA(document: XdmNode): XdmNode {
  return document
    .children()[0]
    ?.children()
    .find((node) => node.localName === 'a') as XdmNode;
}

/** A stylesheet's declarations wrapped in an `xsl:stylesheet` element, version 3.0, with the usual prefixes. */
export function stylesheet(declarations: string): string {
  return `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform"
    xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" xmlns:w="urn:wait" xmlns:exemplar="urn:exemplarjs:xslt" xmlns:err="http://www.w3.org/2005/xqt-errors" exclude-result-prefixes="#all">
  <xsl:output omit-xml-declaration="yes"/>
${declarations}
</xsl:stylesheet>`;
}

/** The line of a stylesheet of `declarations` on which `text` first appears. */
export function lineOf(declarations: string, text: string): number {
  return (
    stylesheet(declarations)
      .split('\n')
      .findIndex((line) => line.includes(text)) + 1
  );
}

/** A resolver that gives one module whatever it is asked for, read from a URI. */
export function createModuleResolver(
  text: string,
  systemId: string
): { resolve: () => { text: string; systemId: string } } {
  return { resolve: () => ({ text, systemId }) };
}

/** The serialized result of transforming a source with a stylesheet of several modules, each given by its name and declarations. */
export function transformModules(
  principal: string,
  modules: Readonly<Record<string, string>>,
  source = '<doc/>',
  options: TransformOptions = {}
): string {
  const read = (href: string) => ({ text: stylesheet(modules[href] as string), systemId: `${BASE_URI}${href}` });
  const compiler = new XsltCompiler({ resources: { uriResolver: { resolve: read } } });
  return compiler.compile(read(principal)).transform(parse(source), options);
}

/** The serialized result of transforming a source with a stylesheet's declarations. */
export function transform(
  declarations: string,
  source = '<doc/>',
  options: TransformOptions = {},
  compilerOptions: XsltCompilerOptions = {}
): string {
  return new XsltCompiler(compilerOptions).compile(stylesheet(declarations)).transform(parse(source), options);
}

/** A template rule for the document node whose body is given. */
export function rootTemplate(body: string): string {
  return `<xsl:template match="/">${body}</xsl:template>`;
}

/** A template rule for the document with the body given, written as text, after the declarations given. */
export function textRootTemplate(body: string, declarations = ''): string {
  return `<xsl:output method="text"/>${declarations}<xsl:template match="/">${body}</xsl:template>`;
}

/** The attributes of the library package `urn:lib`, version 1, as `xslPackage` gives it by default. */
export const LIBRARY_ATTRIBUTES = 'name="urn:lib" package-version="1"';

/** The attributes of the library package `urn:lib`, version 1, which may leave its modes undeclared. */
export const UNDECLARED_MODES_LIBRARY_ATTRIBUTES = `${LIBRARY_ATTRIBUTES} declared-modes="no"`;

/** An `xsl:package` of some declarations, with the usual prefixes and the attributes given. */
export function xslPackage(declarations: string, attributes = LIBRARY_ATTRIBUTES): string {
  return stylesheet(declarations)
    .replace('<xsl:stylesheet', `<xsl:package ${attributes}`)
    .replace('</xsl:stylesheet>', '</xsl:package>');
}

/** What a stylesheet writes for the body of its rule for the document, using the library package `library` with `use` content. */
export function transformUsingLibrary(library: string, body: string, use = '', source = '<doc/>'): string {
  const compiled = new XsltCompiler().compilePackage(library);
  const declarations = `<xsl:use-package name="urn:lib">${use}</xsl:use-package>${rootTemplate(body)}`;
  return transform(declarations, source, {}, { packages: [compiled] });
}

/** The element of a document parsed from text. */
export function documentElement(xml: string): XdmNode {
  const element = parse(xml)
    .children()
    .find((child) => child.kind === NodeKind.ELEMENT);
  if (element === undefined) throw new Error('The document has no element');
  return element;
}

/** The declaration of the XSLT namespace for the prefix `xsl`. */
export const XSL_NAMESPACE_DECLARATION = 'xmlns:xsl="http://www.w3.org/1999/XSL/Transform"';

/** The namespace of serialization parameter documents. */
export const OUTPUT_NAMESPACE = 'http://www.w3.org/2010/xslt-xquery-serialization';

/** More ticks, as items or levels of recursion, than a run that yields counts between readings of the clock. */
export const MORE_THAN_TICKS_PER_CLOCK_READ = 300;

/** The HTML ASCII case-insensitive collation of F&O §5.3.5. */
export const HTML_ASCII_CASE_INSENSITIVE_COLLATION =
  'http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive';

/** The codepoint collation, which orders by Unicode code point. */
export const CODEPOINT_COLLATION = 'http://www.w3.org/2005/xpath-functions/collation/codepoint';

/** Declarations of the external `w:pause` and of `w:wait($value)`, which calls it and gives `$value`. */
export const PAUSE_DECLARATIONS = `<xsl:function name="w:pause" as="empty-sequence()" exemplar:external="yes"/>
<xsl:function name="w:wait" as="item()*" visibility="public"><xsl:param name="value" as="item()*"/><xsl:sequence select="w:pause(), $value"/></xsl:function>`;

/** The expanded name of `w:pause`. */
export const PAUSE = 'Q{urn:wait}pause';

/** Options binding `w:pause` to a promise, so that `w:wait` is async. */
export const WITH_PROMISES: TransformOptions = { externalFunctions: { [PAUSE]: () => Promise.resolve() } };

/** Options binding `w:pause` to a function that returns at once, so that `w:wait` is synchronous. */
export const WITHOUT_PROMISES: TransformOptions = { externalFunctions: { [PAUSE]: () => undefined } };

/** The serialized result, by the async method, of declarations given `w:wait`, with `w:pause` bound to a promise. */
export function transformWithPromises(
  declarations: string,
  source = '<doc/>',
  options: TransformOptions = {}
): Promise<string> {
  const externalFunctions = { ...WITH_PROMISES.externalFunctions, ...options.externalFunctions };
  return transformAsync(PAUSE_DECLARATIONS + declarations, source, { ...options, externalFunctions });
}

/** Resource options whose resolver gives the document of the text given by URI, and nothing for any other. */
export function createResolverOptions(texts: Readonly<Record<string, string>>): TransformOptions {
  const resolve = (href: string) =>
    Object.hasOwn(texts, href) ? { text: texts[href] as string, systemId: href } : undefined;
  return { resources: { uriResolver: { resolve } } };
}

/** Resource options whose resolver gives the document of one text for any URI, read from that URI. */
export function createAnyURIResolverOptions(text: string): TransformOptions {
  return { resources: { uriResolver: { resolve: (href: string) => ({ text, systemId: href }) } } };
}

/** A resolver that answers with a promise of what `resolver` answers, rejected with what it throws. */
export function toAsyncResolver(resolver: URIResolver): URIResolver {
  return { resolve: async (href, base) => resolver.resolve(href, base) };
}

/** Resource options whose resolver answers with a promise of what the resolver of `options` answers. */
export function withAsyncResolver(options: TransformOptions): TransformOptions {
  const resolver = options.resources?.uriResolver;
  if (resolver === undefined) throw new Error('The options have no resolver');
  return { resources: { uriResolver: toAsyncResolver(resolver) } };
}

/** A listener that keeps the warnings and messages of a run, in the lists it gives. */
export function createCollectingListener(): {
  listener: TransformListener;
  warnings: XsltException[];
  messages: XsltMessage[];
} {
  const warnings: XsltException[] = [];
  const messages: XsltMessage[] = [];
  const listener: TransformListener = {
    warning: (warning) => void warnings.push(warning),
    message: (message) => void messages.push(message),
  };
  return { listener, warnings, messages };
}

/** The serialized result of transforming a source with a stylesheet's declarations, by the asynchronous method. */
export function transformAsync(
  declarations: string,
  source = '<doc/>',
  options: TransformOptions = {}
): Promise<string> {
  return new XsltCompiler().compile(stylesheet(declarations)).transformAsync(parse(source), options);
}

/** The error compiling a stylesheet's declarations raises; undefined when it compiles. */
export function compileErrorOf(declarations: string): XsltException | undefined {
  return errorOf(() => new XsltCompiler().compile(stylesheet(declarations)));
}

/** The code of the error compiling a stylesheet's declarations raises; undefined when it compiles. */
export function compileCodeOf(declarations: string): unknown {
  return compileErrorOf(declarations)?.code;
}

/** The code of the error compiling an `xsl:package` of declarations, as the stylesheet, raises; undefined when it compiles. */
export function packageCodeOf(declarations: string, attributes?: string): unknown {
  return codeOf(() => new XsltCompiler().compile(xslPackage(declarations, attributes)));
}

/** The code of the error an action raises, awaited when it is async; undefined when it raises none. */
export async function codeOfAsync(action: () => unknown): Promise<unknown> {
  try {
    await action();
  } catch (error) {
    return (error as { code?: string }).code;
  }
  return undefined;
}

/** Options whose handler keeps each secondary result as `uri=serialized`, in the list it gives. */
export function createResultCollector(): { options: TransformOptions; results: string[] } {
  const results: string[] = [];
  const resultDocumentHandler: TransformOptions['resultDocumentHandler'] = (result) =>
    void results.push(`${result.uri}=${result.serialize()}`);
  return { options: { resultDocumentHandler }, results };
}

/** The engine's own error for a full call stack, as calls nested too deep raise it. */
export function causeStackOverflow(): unknown {
  // Not a tail call, which an engine with proper tail calls, as JavaScriptCore, runs forever.
  const recurse = (): number => recurse() + 1;
  try {
    return recurse();
  } catch (error) {
    return error;
  }
}

/** How many parentheses deep `DEEP_EXPRESSION` nests. */
const DEEP_NESTING = 200_000;

/** An expression nested deeper in parentheses than the call stack allows while it is compiled. */
export const DEEP_EXPRESSION = `${'('.repeat(DEEP_NESTING)}1${')'.repeat(DEEP_NESTING)}`;

/** The declaration of `f:overflow`, an external function that `createOverflowOptions` binds. */
export const OVERFLOW_DECLARATION = '<xsl:function name="f:overflow" exemplar:external="yes"/>';

/** Options whose `f:overflow` raises the engine's error for a full call stack, as calls nested too deep do. */
export function createOverflowOptions(): TransformOptions {
  const overflow = causeStackOverflow();
  return {
    externalFunctions: {
      'Q{urn:f}overflow': () => {
        throw overflow;
      },
    },
  };
}

/** The error an action raises, taken to be an exception of this package; undefined when it raises none. */
export function errorOf(action: () => unknown): XsltException | undefined {
  try {
    action();
  } catch (error) {
    return error as XsltException;
  }
  return undefined;
}

/** The code of the error an action raises; undefined when it raises none. */
export function codeOf(action: () => unknown): unknown {
  return errorOf(action)?.code;
}

/** A stylesheet that runs `fn:transform` on its parameter `inner` with the options written, writing each result serialized. */
export const fnTransformExecutable = (options: string): XsltExecutable =>
  new XsltCompiler().compile(
    stylesheet(`<xsl:output method="text"/><xsl:param name="inner"/><xsl:template name="xsl:initial-template">
      <xsl:variable name="results" select="transform(map { 'stylesheet-text': $inner ${options} })"/>
      <xsl:value-of xmlns:map="http://www.w3.org/2005/xpath-functions/map" select="sort(map:keys($results)) ! (. || '=' || (if ($results(.) instance of xs:string) then $results(.) else serialize($results(.))))" separator=" "/>
    </xsl:template>`)
  );
