import { describe, expect, it } from 'vitest';
import { marks } from '../helpers/patterns.ts';
import { createCollectingListener, transform } from '../helpers/transform.ts';

const SOURCE = '<doc><a><b/><b x="1"/></a><a><b/><b/></a></doc>';

/** An attribute and a namespace node with no parent. */
const PARENTLESS_VARIABLES = `
  <xsl:variable name="attribute" as="node()"><xsl:attribute name="x">1</xsl:attribute></xsl:variable>
  <xsl:variable name="namespace" as="node()"><xsl:namespace name="p">urn:p</xsl:namespace></xsl:variable>`;

/** Templates of mode m that give Y for each node a pattern matches, and n for any other. */
function templatesFor(pattern: string): string {
  return `<xsl:template match="${pattern}" mode="m" priority="5">Y</xsl:template>
    <xsl:template match=".[. instance of node()]" mode="m" priority="-5">n</xsl:template>`;
}

describe('patterns as root(.)//(pattern) selects (XSLT §5.5.3)', () => {
  it('take a predicate on a step in parentheses', () => {
    expect(marks('(b)[1]', '//b', SOURCE)).toBe('YnYn');
    expect(marks('(b)[@x]', '//b', SOURCE)).toBe('nYnn');
    expect(marks('a/(b)[1]', '//b', SOURCE)).toBe('YnYn');
  });

  it('evaluate each operand of a long pattern once', () => {
    expect(marks(`b${' except b[zzz]'.repeat(40)}`, '//b', SOURCE)).toBe('YYYY');
    expect(marks(`a/(b${' except b[zzz]'.repeat(40)})`, '//b', SOURCE)).toBe('YYYY');
    let nested = 'b';
    for (let depth = 0; depth < 40; depth++) nested = `(${nested}|zzz)[last()]`;
    expect(marks(nested, '//b', SOURCE)).toBe('nYnY');
  });

  it('count a position on the self axis from the node itself', () => {
    expect(marks('self::b[1]', '//b', SOURCE)).toBe('YYYY');
    expect(marks('self::b[2]', '//b', SOURCE)).toBe('nnnn');
  });

  it('count a position on the namespace axis among the namespaces of the element', () => {
    const declarations = `<xsl:template match="/">
        <xsl:variable name="marks"><xsl:apply-templates select="/*/namespace::*" mode="m"/></xsl:variable>
        <xsl:value-of select="string-length(translate($marks, 'n', ''))"/>
      </xsl:template>
      <xsl:template match="namespace::*[1]" mode="m" priority="1">Y</xsl:template>
      <xsl:template match="node()" mode="m">n</xsl:template>`;
    expect(transform(declarations, '<doc xmlns:p="urn:p"/>')).toBe('1');
  });

  it('count a position in a step in parentheses from the node the step is taken from', () => {
    expect(marks('doc/(descendant::b[2]|zzz)', '//b', SOURCE)).toBe('nYnn');
  });

  it('evaluate both sides of except and intersect from the same node, filters and all', () => {
    expect(marks('b except (a/b)[1]', '//b', SOURCE)).toBe('YYYY');
    expect(marks('b intersect (a/b)[1]', '//b', SOURCE)).toBe('nnnn');
    expect(marks('b except a/b[@x]', '//b', SOURCE)).toBe('YYYY');
    expect(marks('a/b except a/b[@x]', '//b', SOURCE)).toBe('YnYY');
    expect(marks('/doc/a/b except /doc/a/b[@x]', '//b', SOURCE)).toBe('YnYY');
    expect(marks('(/doc/a/b)[1] | (/doc//b)[last()]', '//b', SOURCE)).toBe('YnnY');
  });
});

describe('attributes and namespace nodes on the self and descendant-or-self axes (XSLT §5.5)', () => {
  /** Which of a document, its element, two attributes, a namespace node, a child element and a text node a pattern matches, then which of an attribute and a namespace node with no parent. */
  function matchesOfNodes(pattern: string): string {
    const declarations = `<xsl:variable name="true" select="true()"/>${PARENTLESS_VARIABLES}
      <xsl:template match="/">
        <xsl:apply-templates select="/, doc, doc/@x, doc/@y, doc/namespace::p, doc/a, doc/text()" mode="m"/>|<xsl:text/>
        <xsl:apply-templates select="$attribute, $namespace" mode="m"/>
      </xsl:template>
      ${templatesFor(pattern)}`;
    return transform(declarations, '<doc x="1" y="2" xmlns:p="urn:p"><a/>t</doc>').replaceAll(/\s/gv, '');
  }

  it.each([
    '@x/self::node()',
    '@x/descendant-or-self::node()',
    '@x/self::node()[1]',
    '@x/descendant-or-self::node()[1]',
    '@x/self::attribute(x)',
    '@x/self::node()/self::node()',
    '@x/(self::node()|b)',
  ])('are matched by %s, reached by the attribute step', (pattern) => {
    expect(matchesOfNodes(pattern)).toBe('nnYnnnn|Yn');
  });

  it('are matched when a namespace step reaches them, or a step from the root', () => {
    expect(matchesOfNodes('namespace::*/self::node()')).toBe('nnnnYnn|nY');
    expect(matchesOfNodes('namespace::p/self::node()')).toBe('nnnnYnn|nY');
    expect(matchesOfNodes('//@x/self::node()')).toBe('nnYnnnn|nn');
  });

  it.each([
    'self::node()',
    'descendant-or-self::node()',
    'descendant-or-self::node()[1]',
    'descendant-or-self::node()[$true]',
    '(self::node())[1]',
    'self::node() except (zzz)[1]',
    '(self::node()|b)[true()]',
    'self::node() except zzz',
  ])('are matched by %s, which can start at any node', (pattern) => {
    expect(matchesOfNodes(pattern)).toBe('YYYYYYY|YY');
  });

  it.each([
    ['self::attribute()', 'nnYYnnn|Yn'],
    ['self::attribute(x)', 'nnYnnnn|Yn'],
    ['self::attribute()[1]', 'nnYYnnn|Yn'],
    ['self::attribute()[2]', 'nnnnnnn|nn'],
    ['(self::attribute())[1]', 'nnYYnnn|Yn'],
    ['self::attribute() | a', 'nnYYnYn|Yn'],
    ['descendant-or-self::attribute()', 'nnYYnnn|Yn'],
    ['self::namespace-node()', 'nnnnYnn|nY'],
  ])('are matched by a step of their own kind: %s', (pattern, expected) => {
    expect(matchesOfNodes(pattern)).toBe(expected);
  });

  it.each([
    ['@x/self::*', 'nnnnnnn|nn'],
    ['@x/self::node()[2]', 'nnnnnnn|nn'],
    ['doc/descendant-or-self::node()', 'nYnnnYY|nn'],
    ['doc/descendant-or-self::node()[$true]', 'nYnnnYY|nn'],
    ['doc/(descendant-or-self::node()|zzz)', 'nYnnnYY|nn'],
    ['doc/(self::node()/descendant-or-self::node()|zzz)', 'nYnnnYY|nn'],
    ['/descendant-or-self::node()', 'YYnnnYY|nn'],
    ['//self::attribute()', 'nnnnnnn|nn'],
    ['doc/self::attribute()', 'nnnnnnn|nn'],
  ])('are not descendants of their element: %s', (pattern, expected) => {
    expect(matchesOfNodes(pattern)).toBe(expected);
  });
});

describe('element tests on the attribute and namespace axes, which no node passes', () => {
  it.each(['attribute::element(a)[@x = 1]', 'namespace::element()[@x = 1]'])(
    'asks nothing of elements for %s',
    (pattern) => {
      const { listener, warnings } = createCollectingListener();
      const declarations = `<xsl:mode on-no-match="shallow-copy"/><xsl:template match="${pattern}"/>`;
      expect(transform(declarations, '<a x="q"/>', { listener })).toBe('<a x="q"/>');
      expect(warnings).toEqual([]);
    }
  );
});

describe('nodes with no parent, as a first step matches them (XSLT §5.5.3)', () => {
  /** Which of an element with no parent, its child, an attribute and a namespace node a pattern matches; the last two have no parent. */
  function matchesOfParentless(pattern: string): string {
    const declarations = `<xsl:variable name="element" as="element()"><a><b/></a></xsl:variable>${PARENTLESS_VARIABLES}
      <xsl:template match="/"><xsl:apply-templates select="$element, $element/b, $attribute, $namespace" mode="m"/></xsl:template>
      ${templatesFor(pattern)}`;
    return transform(declarations);
  }

  it.each([
    ['a', 'Ynnn'],
    ['a[1]', 'Ynnn'],
    ['@x', 'nnYn'],
    ['@x[1]', 'nnYn'],
    ['@x[last()]', 'nnYn'],
    ['namespace::p', 'nnnY'],
    ['namespace::p[1]', 'nnnY'],
  ])('match alone: %s', (pattern, expected) => {
    expect(matchesOfParentless(pattern)).toBe(expected);
  });

  it.each([
    ['a except zzz', 'Ynnn'],
    ['a intersect a', 'Ynnn'],
    ['a[1] except zzz', 'Ynnn'],
    ['@x except @zzz', 'nnYn'],
    ['namespace::p except zzz', 'nnnY'],
    ['descendant-or-self::node()[last()] except zzz', 'nYYY'],
    ['(a|zzz)/b', 'nYnn'],
    ['(a|zzz)/b[last()]', 'nYnn'],
    ['(a[1]|zzz)/b', 'nYnn'],
  ])('match in a set operation: %s', (pattern, expected) => {
    expect(matchesOfParentless(pattern)).toBe(expected);
  });

  it.each([
    ['(a)[1]', 'Ynnn'],
    ['(node())[1]', 'YYnn'],
    ['(a|zzz)[1]', 'Ynnn'],
    ['a/(b)[1]', 'nYnn'],
    ['(a/b|zzz)[last()]', 'nYnn'],
    ['(node()|@zzz)[1]', 'YYnn'],
    ['a except (zzz)[1]', 'Ynnn'],
  ])('match when the pattern is evaluated: %s', (pattern, expected) => {
    expect(matchesOfParentless(pattern)).toBe(expected);
  });

  it.each(['a[2]', 'a[2] except zzz', '(a)[2]', 'a/a', '(a/a)[1]', '(a/a|zzz)/b', 'a except a', 'zzz/b', '/a', '//a'])(
    'match nothing that a step after the first, or a position, rules out: %s',
    (pattern) => {
      expect(matchesOfParentless(pattern)).toBe('nnnn');
    }
  );

  it.each(['a/(a|zzz)', 'zzz|(a/(a|zzz)|zzz)', '(a/(a|zzz))[1]'])(
    'match from themselves, as the first step of a path in parentheses after a step gives them: %s',
    (pattern) => {
      expect(matchesOfParentless(pattern)).toBe('Ynnn');
    }
  );
});

describe('default priorities (XSLT §6.5)', () => {
  /** A document with an element in a namespace, a processing instruction and an attribute. */
  const PRIORITY_SOURCE = '<doc xmlns:p="urn:p" a="1"><p:x/><?t d?><x/>text</doc>';

  /** Whether a rule for a pattern, with its default priority, beats a rule of some priority for the nodes `select` gives. */
  function beats(pattern: string, select: string, priority: number): boolean {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="${select}" mode="m"/></xsl:template>
      <xsl:template match="${pattern}" mode="m" xmlns:p="urn:p">Y</xsl:template>
      <xsl:template match="." mode="m" priority="${priority}">n</xsl:template>`;
    return transform(declarations, PRIORITY_SOURCE) === 'Y';
  }

  /** How far a rival's priority is set from the default priority on either side. */
  const MARGIN = 0.05;

  it.each([
    ['p:*', -0.25, '/*/*[1]'],
    ['*:x', -0.25, '/*/x'],
    ['processing-instruction(t)', 0, '//processing-instruction()'],
    ['document-node(element(doc))', 0, '/'],
    ['document-node(element(doc, xs:untyped))', 0.25, '/'],
    ['element(doc, xs:untyped)', 0.25, '/*'],
    ['element(*, xs:untyped)', 0, '/*'],
    ['.', -1, '/*'],
  ])('of %s is %s', (pattern, priority, select) => {
    expect([beats(pattern, select, priority - MARGIN), beats(pattern, select, priority + MARGIN)]).toEqual([
      true,
      false,
    ]);
  });
});

describe('patterns whose last step is a group or tests the name in a predicate (XSLT §5.5.3)', () => {
  it.each([
    ["*[local-name() = 'x']", 'YnY'],
    ['doc/(x | x[@y])', 'nnY'],
    ['doc/(x | text())', 'nYY'],
  ])('match by their last step: %s', (pattern, expected) => {
    expect(marks(pattern, '/*/node()', '<doc><p:x xmlns:p="urn:p"/>t<x/></doc>')).toBe(expected);
  });
});
