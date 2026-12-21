import { describe, expect, it } from 'vitest';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { AS_TEXT, attributeValueOf, ConstantAttributeValue, TokenReader } from '@/runtime/expressions/attribute-values';
import { ConstantTemplate, SingleExpressionTemplate } from '@/runtime/expressions/value-templates';
import { createDynamicContext, StringExpression } from '../../helpers/expressions.ts';
import { codeOf } from '../../helpers/transform.ts';

/** A context in a synchronous run. */
const context = createDynamicContext(SYNCHRONOUS);

describe("an instruction's attribute value (XSLT §5.6.1)", () => {
  it('reads text as it is, whitespace and all: once at compile time when constant, else at run time', () => {
    const constant = attributeValueOf(AS_TEXT, new ConstantTemplate(' , '));
    const computed = attributeValueOf(AS_TEXT, new SingleExpressionTemplate(new StringExpression(' . ')));
    expect(constant).toBeInstanceOf(ConstantAttributeValue);
    expect([constant.valueOf(context), computed.valueOf(context)]).toEqual([' , ', ' . ']);
  });

  it('raises XTDE0030 for computed text that is none of the values the attribute may hold', () => {
    const reader = new TokenReader('order', new Map([['ascending', 1]]));
    /** The attribute value read from a computed text. */
    const computed = (text: string) =>
      attributeValueOf(reader, new SingleExpressionTemplate(new StringExpression(text)));
    expect(computed(' ascending ').valueOf(context)).toBe(1);
    expect(codeOf(() => computed('up').valueOf(context))).toBe('XTDE0030');
  });
});
