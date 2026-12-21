import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmNode } from '@exemplarjs/xdm';
import { sequenceOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import { XsltCompiler } from '@/index';
import { type SpaceRule, stripSelection } from '@/runtime/documents/strip-space';
import { parse, stylesheet } from '../../helpers/transform.ts';

/** What templates give for nodes of a source selected by a path, by a stylesheet that strips whitespace in `b`. */
function applyToStripped(source: string, select: (document: XdmNode) => XdmNode[]): string {
  const executable = new XsltCompiler().compile(
    stylesheet(`<xsl:strip-space elements="b"/>
      <xsl:template match="text()">[<xsl:value-of select="string-length(.)"/>]</xsl:template>
      <xsl:template match="@*">@<xsl:value-of select="name()"/></xsl:template>
      <xsl:template match="namespace-node()">ns:<xsl:value-of select="name()"/></xsl:template>`)
  );
  return executable
    .applyTemplates(select(parse(source)))
    .toArray()
    .map((item) => (item as XdmNode).stringValue)
    .join('');
}

describe('a selection in a document the stylesheet strips', () => {
  it('keeps a whitespace text node that is not stripped, though one like it before is', () => {
    const result = applyToStripped('<a><b> </b> <c/></a>', (document) => [
      document.children()[0]?.children()[1] as XdmNode,
    ]);
    expect(result).toBe('[1]');
  });

  it('gives nothing for a text node that is stripped', () => {
    const result = applyToStripped('<a><b> </b> <c/></a>', (document) => [
      document.children()[0]?.children()[0]?.children()[0] as XdmNode,
    ]);
    expect(result).toBe('');
  });

  it('finds the attributes and namespace nodes of an element after stripped text', () => {
    const result = applyToStripped('<a><b> </b><c x="1" y="2" xmlns:p="urn:p"/></a>', (document) => {
      const c = document.children()[0]?.children()[1] as XdmNode;
      return [c.attributes()[1] as XdmNode, c.namespaceNodes().find((node) => node.localName === 'p') as XdmNode];
    });
    expect(result).toBe('@yns:p');
  });
});

/** A rule of xsl:strip-space or xsl:preserve-space, as `kind` says, for a name test, `*` for any namespace or name. */
function spaceRule(kind: 'strip' | 'preserve', test: string, precedence: number, priority: number): SpaceRule {
  const [namespaceURI, localName] = test.split(':').map((part) => (part === '*' ? undefined : part));
  return { strips: kind === 'strip', namespaceURI, localName, precedence, priority };
}

/** How many text nodes are left of `<p:b> </p:b>`, in namespace `p`, by space rules in the order given. */
function countTextLeftBy(rules: readonly SpaceRule[]): number {
  const document = parse('<p:b xmlns:p="p"> </p:b>');
  const [stripped] = stripSelection(new SingletonSequence(document), rules, new WeakMap()).toArray();
  return (stripped as XdmNode).children()[0]?.children().length ?? 0;
}

describe('the best rule for an element name (XSLT §4.4.2)', () => {
  it('is the one of highest import precedence, whatever the priorities and the order', () => {
    expect(countTextLeftBy([spaceRule('strip', '*:*', 1, -0.5), spaceRule('preserve', 'p:b', 0, 0)])).toBe(0);
    expect(countTextLeftBy([spaceRule('preserve', 'p:b', 0, 0), spaceRule('strip', '*:*', 1, -0.5)])).toBe(0);
  });

  it('is the one of highest priority among those of the same precedence, whatever the order', () => {
    expect(countTextLeftBy([spaceRule('strip', '*:*', 0, -0.5), spaceRule('preserve', 'p:b', 0, 0)])).toBe(1);
    expect(countTextLeftBy([spaceRule('preserve', 'p:b', 0, 0), spaceRule('strip', '*:*', 0, -0.5)])).toBe(1);
  });

  it('is the last in declaration order among those of the same precedence and priority', () => {
    expect(countTextLeftBy([spaceRule('strip', '*:b', 0, -0.25), spaceRule('preserve', 'p:*', 0, -0.25)])).toBe(1);
    expect(countTextLeftBy([spaceRule('preserve', 'p:*', 0, -0.25), spaceRule('strip', '*:b', 0, -0.25)])).toBe(0);
  });
});

describe('an item of a selection the stylesheet strips', () => {
  it('is itself when it is no node, or a node of a tree with no document', () => {
    const rules = [spaceRule('strip', '*:*', 0, -0.5)];
    const executable = new XsltCompiler().compile(
      stylesheet('<xsl:function name="f:e" as="element()" visibility="public"><e> </e></xsl:function>')
    );
    const element = executable.callFunction('Q{urn:f}e').at(0) as XdmNode;
    const number = XdmAtomicValue.integer(1);
    const [numberResult, elementResult] = stripSelection(sequenceOf([number, element]), rules, new WeakMap());
    expect(numberResult).toBe(number);
    expect(elementResult).toBe(element);
  });

  it('keeps whitespace where xml:space="preserve" is in force, and strips it under a closer xml:space="default"', () => {
    const result = applyToStripped(
      '<a><b xml:space="preserve"> <b xml:space="default"> </b><b> </b></b></a>',
      (document) => [document]
    );
    expect(result).toBe('[1][1]');
  });
});
