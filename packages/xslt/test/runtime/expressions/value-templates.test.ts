import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { ASYNC, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { ConstantValue } from '@/runtime/expressions/expressions';
import {
  ConstantTemplate,
  CompositeTemplate,
  SingleExpressionTemplate,
  textOf,
} from '@/runtime/expressions/value-templates';
import { createDynamicContext, StringExpression } from '../../helpers/expressions.ts';
import {
  codeOf,
  WITHOUT_PROMISES,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

/** A context in an async run. */
const context = createDynamicContext(ASYNC);

describe('a value template (XSLT §5.6)', () => {
  it('gives its text as one string', () => {
    const template = new CompositeTemplate([
      new ConstantTemplate('a'),
      new SingleExpressionTemplate(new StringExpression('b', SYNCHRONOUS)),
    ]);
    expect(template.evaluateAsString(context)).toBe('ab');
    expect(new ConstantTemplate('c').evaluateAsString()).toBe('c');
  });

  it('gives its text after its async expressions resolve', async () => {
    const single = new SingleExpressionTemplate(new StringExpression('b', ASYNC));
    const composite = new CompositeTemplate([new ConstantTemplate('a'), single]);
    expect(single.isAsync && composite.isAsync).toBe(true);
    expect(await single.evaluateAsStringAsync(context)).toBe('b');
    expect(await composite.evaluateAsStringAsync(context)).toBe('ab');
    expect(await new CompositeTemplate([single, single]).evaluateAsStringAsync(context)).toBe('bb');
  });

  it('gives its text synchronously when none of its async expressions is pending', () => {
    const asyncConstant = new ConstantValue(new SingletonSequence(XdmAtomicValue.string('b')));
    asyncConstant.isAsync = true;
    const composite = new CompositeTemplate([new ConstantTemplate('a'), new SingleExpressionTemplate(asyncConstant)]);
    expect(composite.evaluateAsStringAsync(context)).toBe('ab');
  });
});

describe('the text of a value (XSLT §5.7.2)', () => {
  it('drops zero-length text nodes, joins adjacent text nodes, and puts the separator between the rest', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="empty" as="text()"><xsl:value-of select="''"/></xsl:variable>
      <xsl:variable name="t" as="text()"><xsl:value-of select="'t'"/></xsl:variable>
      <xsl:value-of select="$empty, 'a', $empty, $t, $empty, $t, r, [1, [2]]" separator="-"/>|<r a="{$t, $empty, $t, 1}"/>
      <xsl:value-of select="[3, 4]" separator="-"/></xsl:template>`;
    expect(transform(declarations, '<r/>')).toBe('a-tt--1-2|<r a="tt 1"/>3-4');
  });

  it('raises PROMISE_NOT_AWAITED for a promise in place of a value', () => {
    const pending = Promise.resolve(new SingletonSequence(XdmAtomicValue.string('a')));
    expect(codeOf(() => textOf(pending as unknown as XdmValue, ' '))).toBe('PROMISE_NOT_AWAITED');
  });
});

describe('xsl:value-of with a separator (XSLT §11.4.3)', () => {
  /** A stylesheet whose xsl:value-of joins async items by a separator its attribute value template gives. */
  const DECLARATIONS = `<xsl:template match="/"><xsl:value-of select="w:wait((1, 2))" separator="{name(*)}"/></xsl:template>`;

  it('gives its text synchronously from evaluateAsStringAsync for a synchronous expression', () => {
    const separated = new SingleExpressionTemplate(new StringExpression('a', SYNCHRONOUS), new ConstantTemplate('-'));
    expect(separated.evaluateAsStringAsync(context)).toBe('a');
  });

  it('joins async items, in an async run and in a synchronous one', async () => {
    expect(await transformWithPromises(DECLARATIONS, '<r/>')).toBe('1r2');
    expect(transform(PAUSE_DECLARATIONS + DECLARATIONS, '<r/>', WITHOUT_PROMISES)).toBe('1r2');
  });
});
