import { describe, expect, it } from 'vitest';
import { matchedByEach, NODES_OF_DOCUMENT, NODES_OF_FRAGMENTS } from '../../helpers/patterns.ts';
import { transform } from '../../helpers/transform.ts';

/** A pattern, the nodes of the document it matches, and those of the trees without a document node it matches. */
type PatternCase = readonly [pattern: string, inDocument: string, inFragments: string];

/** Checks each pattern against the nodes of the document and of the fragments, in one stylesheet each. */
function expectMatches(cases: readonly PatternCase[]): void {
  const patterns = cases.map(([pattern]) => pattern);
  const inDocument = matchedByEach(patterns, NODES_OF_DOCUMENT);
  const inFragments = matchedByEach(patterns, NODES_OF_FRAGMENTS);
  expect(cases.map(([pattern], index) => [pattern, inDocument[index], inFragments[index]])).toEqual(cases);
}

/** The namespace nodes for the prefix p in the document. */
const NAMESPACES_OF_DOCUMENT = ['doc1', 'sec1', 'para1', 'para2', 'sec2', 'para3', 'para4', 'p:note1']
  .map((element) => `${element}/namespace::p`)
  .join(' ');

/** The namespace nodes for the prefix p in the fragments, the last one on its own. */
const NAMESPACES_OF_FRAGMENTS = ['sec1', 'para1', 'para2', 'sec2', 'para3', '']
  .map((element) => (element === '' ? 'namespace::p' : `${element}/namespace::p`))
  .join(' ');

describe('steps after the first (XSLT §5.5.3)', () => {
  it('reach a node by their axis from a node the steps before them match', () => {
    expectMatches([
      ['sec/@lang', 'sec1/@lang', 'sec1/@lang'],
      ['doc/namespace::p', 'doc1/namespace::p', ''],
      ['doc//para', 'para1 para2 para3 para4', ''],
    ]);
  });

  it('count a position among descendants from each node the step is taken from', () => {
    expectMatches([
      ['sec/descendant::para[1]', 'para1 para3', 'para1 para3'],
      ['sec/descendant::para[last()]', 'para3', 'para3'],
      ['@lang/descendant-or-self::attribute()[1]', 'doc1/@lang sec1/@lang para2/@lang', 'sec1/@lang para2/@lang @lang'],
    ]);
  });

  it('pass the node test of a kind test with a type annotation', () => {
    expectMatches([
      ['document-node(element(doc))', '/', ''],
      ['element(*, xs:untyped)[@lang]', 'doc1 sec1 para2', 'sec1 para2'],
    ]);
  });
});

describe('first steps (XSLT §5.5.3)', () => {
  it('match an attribute or namespace node on its own as well as one on an element', () => {
    expectMatches([
      ['@lang', 'doc1/@lang sec1/@lang para2/@lang', 'sec1/@lang para2/@lang @lang'],
      ['namespace::p', NAMESPACES_OF_DOCUMENT, NAMESPACES_OF_FRAGMENTS],
    ]);
  });

  it('give a node on the self axis from itself, an attribute as any other (XSLT §5.5)', () => {
    expectMatches([['self::attribute(lang)', 'doc1/@lang sec1/@lang para2/@lang', 'sec1/@lang para2/@lang @lang']]);
  });
});

describe('groups in parentheses after a step (XSLT §5.5.3)', () => {
  it('match the nodes that either side of the union selects from the origin', () => {
    expectMatches([
      ['doc/(sec|para)', 'sec1 para4', ''],
      ['sec/(para|sec)', 'para1 para2 sec2 para3', 'sec1 para1 para2 sec2 para3'],
    ]);
  });

  it('ask both sides of except and intersect about the same origin', () => {
    expectMatches([
      ['doc/(sec intersect *[@lang])', 'sec1', ''],
      ['doc/(* except sec)', 'para4 p:note1', ''],
      ['sec/((para|sec) except para[1])', 'para2 sec2', 'sec1 para2 sec2'],
    ]);
  });

  it('filter by position the nodes the group gives from one origin, the origin among them with no parent', () => {
    expectMatches([
      ['sec/(para|sec)[@lang][1]', 'para2', 'sec1'],
      ['$fragments/(sec|para)[1]', '', 'sec1'],
      ['$fragments/(sec|para)[2]', '', 'para1'],
      ['sec[para[@lang]]/(para)[1]', 'para1', 'para1'],
    ]);
  });

  it('give the nodes of a variable from any origin that the steps before reach, in any tree', () => {
    expectMatches([
      ['sec/($paras)', 'para1 para2 para3', ''],
      ['q/($paras)', '', ''],
      ['$fragments/($paras)', 'para1 para2 para3', ''],
      ['sec/($paras except para[1])', 'para1 para2 para3', ''],
      ['$fragments/($paras except para[1])', 'para1 para2 para3', ''],
    ]);
  });
});

describe('groups in parentheses first (XSLT §5.5.3)', () => {
  it('ask a side that is itself a group about the origin of the outer one', () => {
    expectMatches([['(para except para[@lang]) except para[1]', '', '']]);
  });

  it('search from above the root, where the root is not a document node, for a group whose first step is not a child step', () => {
    expectMatches([
      ['(descendant::para)[2]', 'para2', 'para2'],
      ['(@lang|para)[1]', 'doc1/@lang sec1/@lang para2/@lang para3', 'sec1/@lang para2/@lang para3 @lang'],
    ]);
  });

  it('ask a positionally filtered group, as a side of except or the base of another group, about one origin', () => {
    expectMatches([
      ['(para|sec)[1] except para[@lang]', 'sec1 para1 para3', 'sec1 para1 para3'],
      ['((para|sec)[1])[1]', 'sec1 para1 para3', 'sec1 para1 para3'],
    ]);
  });

  it('test conditions on a node the group matches, its position aside', () => {
    expectMatches([['(sec|para)[@lang]', 'sec1 para2', 'sec1 para2']]);
  });

  it('filter by position what the group selects from an origin, and from above a root that is no document', () => {
    expectMatches([
      ['((para|sec) except para[1])[1]', 'sec1 para2', 'sec1 para2'],
      ['($paras|para)[1]', 'para1', ''],
      ['(para|$paras)[2]', 'para2', ''],
    ]);
  });

  it('match the nodes of id() and key() from any origin', () => {
    expectMatches([
      ["id('s1')", 'sec1', ''],
      ["key('by-lang', 'de')/text()", 'para2/text()', ''],
    ]);
  });
});

describe('a group first that gives nodes of other trees (XSLT §5.5.3)', () => {
  it('counts the nodes of its own tree and of the others among those it filters by position, from above a root too', () => {
    const declarations = `<xsl:output method="text"/>
      <xsl:variable name="other"><b/></xsl:variable>
      <xsl:variable name="loose" as="element()"><a><b/><b/></a></xsl:variable>
      <xsl:variable name="alone" as="element()"><b/></xsl:variable>
      <xsl:template match="/"><xsl:apply-templates select="$loose/b, $alone"/></xsl:template>
      <xsl:template match="($other/b | b)[last() = 3]">Y</xsl:template>
      <xsl:template match="($other/b | b)[last() = 2]">A</xsl:template>
      <xsl:template match="b">n</xsl:template>`;
    expect(transform(declarations)).toBe('YYA');
  });
});
