import { describe, expect, it } from 'vitest';
import { codepointCollation, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import {
  type AttributeValue,
  ComputedAttributeValue,
  ConstantAttributeValue,
  derivedValueOf,
  TokenReader,
} from '@/runtime/expressions/attribute-values';
import { SingleExpressionTemplate } from '@/runtime/expressions/value-templates';
import { CASE_ORDERS, defaultComparerOf } from '@/runtime/sorting/collations';
import { createDynamicContext, StringExpression } from '../../helpers/expressions.ts';
import { BASE_URI, CODEPOINT_COLLATION, codeOf, transform } from '../../helpers/transform.ts';

/** The order a key's `lang` and `case-order` give. */
function languageOrderOf(
  lang: AttributeValue<string> | undefined,
  caseFirst: AttributeValue<'upper' | 'lower'> | undefined
): AttributeValue<(first: string, second: string) => number> {
  return derivedValueOf(defaultComparerOf, new ConstantAttributeValue(codepointCollation), lang, caseFirst);
}

/** A context in a synchronous run. */
const context = createDynamicContext(SYNCHRONOUS);

describe('the order of a sort key with lang or case-order (XSLT §13.1.3)', () => {
  it('makes the comparer once when lang and case-order are constant', () => {
    const order = languageOrderOf(
      new ConstantAttributeValue('en'),
      new ConstantAttributeValue<'upper' | 'lower'>('upper')
    );
    const comparer = order.valueOf(context);
    expect(order.valueOf(context)).toBe(comparer);
    expect(comparer('A', 'a')).toBeLessThan(0);
  });

  it('orders by the language alone without a case-order', () => {
    const comparer = languageOrderOf(new ConstantAttributeValue('sv'), undefined).valueOf(context);
    expect(comparer('ä', 'z')).toBeGreaterThan(0);
  });

  it('falls back past the suffixes of a language it does not know (XSLT §13.1.3)', () => {
    const comparer = languageOrderOf(new ConstantAttributeValue('sv-a'), undefined).valueOf(context);
    expect(comparer('ä', 'z')).toBeGreaterThan(0);
  });

  it('orders as with no lang for a language with no known prefix (XSLT §13.1.3)', () => {
    const comparer = languageOrderOf(new ConstantAttributeValue('x-foo'), undefined).valueOf(context);
    expect(comparer('a', 'b')).toBeLessThan(0);
  });

  it('evaluates a computed case-order on each sort', () => {
    const caseOrder = new StringExpression('lower-first');
    const order = languageOrderOf(
      undefined,
      new ComputedAttributeValue(
        new SingleExpressionTemplate(caseOrder),
        undefined,
        new TokenReader('case-order', CASE_ORDERS)
      )
    );
    expect(order.valueOf(context)('a', 'A')).toBeLessThan(0);
    order.valueOf(context);
    expect(caseOrder.evaluations).toBe(2);
  });
});

describe('a sort key with no lang or case-order (XSLT §13.1.3)', () => {
  it('orders by the default collation', () => {
    expect(languageOrderOf(undefined, undefined).valueOf(context)).toBe(codepointCollation.compare);
    expect(languageOrderOf(new ConstantAttributeValue(''), undefined).valueOf(context)).toBe(
      codepointCollation.compare
    );
  });
});

/** Some strings in the order some `xsl:sort` attributes put them, the sort written with a base URI. */
function sortedWith(attributes: string, base = BASE_URI): string {
  return transform(`<xsl:output method="text"/><xsl:template match="/">
    <xsl:value-of separator="|"><xsl:perform-sort select="('b', 'a', 'B', 'A')">
      <xsl:sort xml:base="${base}" ${attributes}/></xsl:perform-sort></xsl:value-of></xsl:template>`);
}

describe('a collation computed at run time (XSLT §13.1.3)', () => {
  it('orders by the collation its URI names', () => {
    expect(sortedWith(`collation="{'http://www.w3.org/2013/collation/UCA?lang=en;caseFirst=upper'}"`)).toBe('A|a|B|b');
  });

  it('resolves a relative URI against the base URI of the xsl:sort', () => {
    const base = 'http://www.w3.org/2005/xpath-functions/collation/';
    expect(sortedWith(`collation="{'codepoint'}"`, base)).toBe('A|B|a|b');
  });

  it('raises XTDE1035 for a collation that is not supported', () => {
    expect(codeOf(() => sortedWith(`collation="{'codepoint'}"`))).toBe('XTDE1035');
  });

  it('ignores lang and case-order', () => {
    const codepoint = `collation="{'${CODEPOINT_COLLATION}'}"`;
    expect(sortedWith(`${codepoint} lang="en" case-order="lower-first"`)).toBe('A|B|a|b');
  });
});
