import { Matcher } from '@/runtime/patterns/patterns';
import type { Transform } from '@/runtime/transform/transform';
import { rootTemplate, transform } from './transform.ts';

/** A transform that no matcher or key condition of these tests reads. */
export const TRANSFORM = {} as Transform;

/** A matcher that asks a function. */
export class FunctionMatcher extends Matcher {
  readonly test: (item: unknown) => boolean;

  constructor(test: (item: unknown) => boolean) {
    super();
    this.test = test;
  }

  matches(item: unknown): boolean {
    return this.test(item);
  }
}

/** The document patterns are matched against. Its elements are known as doc1, sec1, para1 and so on, numbered by name. */
const DOCUMENT = [
  '<doc xmlns:p="urn:p" lang="en">',
  '<sec xml:id="s1" lang="fr"><para/><para lang="de">t</para><sec><para/></sec></sec>',
  '<para/>',
  '<p:note p:kind="k"/>',
  '<!--c--><?pi d?>',
  '</doc>',
].join('');

/** Every node of the document, but for the namespace nodes of the xml prefix. */
export const NODES_OF_DOCUMENT = '/ | //node() | //@* | //namespace::p';

/** Every node of the tree whose root is the context item. */
export const NODES_OF_TREE = 'descendant-or-self::node() | .//@* | .//namespace::p';

/** Every node of the trees that have no document node: one of elements, and one of each kind of node that can be alone. */
export const NODES_OF_FRAGMENTS = `$fragments ! (${NODES_OF_TREE})`;

/** What the patterns may refer to, and the labels the nodes they match are known by. */
const DECLARATIONS = `
  <xsl:output method="text"/>
  <xsl:template match=".[. instance of node()]" mode="#all" priority="-5"/>
  <xsl:key name="by-lang" match="*" use="@lang"/>
  <xsl:variable name="one" select="1"/>
  <xsl:variable name="yes" select="true()"/>
  <xsl:variable name="paras" select="//sec/para"/>
  <xsl:variable name="fragments" as="node()*">
    <sec lang="fr" xmlns:p="urn:p"><para/><para lang="de">t</para><sec><para/></sec></sec>
    <xsl:attribute name="lang">de</xsl:attribute>
    <xsl:namespace name="p">urn:p</xsl:namespace>
    <xsl:text>t</xsl:text>
    <xsl:comment>c</xsl:comment>
    <xsl:processing-instruction name="pi">d</xsl:processing-instruction>
  </xsl:variable>
  <xsl:function name="f:label" as="xs:string">
    <xsl:param name="node" as="node()"/>
    <xsl:sequence select="
      if ($node instance of document-node()) then '/'
      else if ($node instance of element())
      then name($node) || count($node/(ancestor::* | preceding::*)[name() = name($node)]) + 1
      else string-join(($node/../f:label(.), f:local-label($node)), '/')"/>
  </xsl:function>
  <xsl:function name="f:local-label" as="xs:string">
    <xsl:param name="node" as="node()"/>
    <xsl:sequence select="
      if ($node instance of attribute()) then '@' || name($node)
      else if ($node instance of namespace-node()) then 'namespace::' || name($node)
      else if ($node instance of text()) then 'text()'
      else if ($node instance of comment()) then 'comment()'
      else 'processing-instruction()'"/>
  </xsl:function>`;

/** The lines a stylesheet writes, made of some declarations and what its rule for the document does. */
export function linesOf(declarations: string, body: string): string[] {
  return transform(DECLARATIONS + declarations + rootTemplate(body), DOCUMENT)
    .split('\n')
    .map((line) => line.trim());
}

/** An instruction that writes a line break. */
export const END_OF_LINE = '<xsl:text>&#10;</xsl:text>';

/** For each of some expressions, the labels of the nodes it selects. */
export function selectedByEach(expressions: readonly string[]): string[] {
  const lines = expressions.map((expression) => `<xsl:value-of select="(${expression}) ! f:label(.)"/>${END_OF_LINE}`);
  return linesOf('', lines.join('')).slice(0, expressions.length);
}

/** For each of some patterns, the labels of the nodes a template rule for it matches, of those an expression selects. */
export function matchedByEach(patterns: readonly string[], nodes: string): string[] {
  const rules = patterns.map(
    (pattern, index) =>
      `<xsl:template match="${pattern}" mode="m${index}" xmlns:p="urn:p"><xsl:value-of select="f:label(.) || ' '"/></xsl:template>`
  );
  const lines = patterns.map((_, index) => `<xsl:apply-templates select="${nodes}" mode="m${index}"/>${END_OF_LINE}`);
  return linesOf(rules.join(''), lines.join('')).slice(0, patterns.length);
}

/**
 * Patterns whose matches among some nodes are found together, in one stylesheet: each is added as tests are
 * collected, and the first lookup compiles them all.
 */
export class PatternBatch {
  readonly #nodes: string;
  readonly #patterns: string[] = [];
  #matched: Map<string, string | undefined> | undefined;

  constructor(nodes: string) {
    this.#nodes = nodes;
  }

  /** Adds patterns to look up later. */
  add(patterns: readonly string[]): void {
    this.#patterns.push(...patterns);
  }

  /** The labels of the nodes a pattern added matches. */
  matched(pattern: string): string | undefined {
    if (this.#matched === undefined) {
      const matched = matchedByEach(this.#patterns, this.#nodes);
      this.#matched = new Map(this.#patterns.map((each, index) => [each, matched[index]]));
    }
    if (!this.#matched.has(pattern)) throw new Error(`The pattern ${pattern} was not added to the batch`);
    return this.#matched.get(pattern);
  }
}

/** For each node an expression selects, in order, `Y` where a pattern matches it and `n` where it does not. */
export function marks(pattern: string, select: string, source: string, declarations = ''): string {
  return transform(
    `<xsl:output method="text"/>${declarations}
    <xsl:template match="/"><xsl:apply-templates select="${select}" mode="m"/></xsl:template>
    <xsl:template match="${pattern}" mode="m">Y</xsl:template>
    <xsl:template match="node() | @*" mode="m" priority="-9">n</xsl:template>`,
    source
  );
}
