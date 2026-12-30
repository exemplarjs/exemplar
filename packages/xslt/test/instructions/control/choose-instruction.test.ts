import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression, READS_NOTHING, StaticTypes, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import type { XsltException } from '@/index';
import { ChooseInstruction } from '@/instructions/control/choose-instruction';
import { NO_OP } from '@/instructions/instruction';
import { createDynamicContext, DROPPING_OUTPUT } from '../../helpers/expressions.ts';
import {
  errorOf,
  lineOf,
  PAUSE_DECLARATIONS,
  rootTemplate,
  transform,
  transformWithPromises,
  WITHOUT_PROMISES,
} from '../../helpers/transform.ts';

/** An `xsl:choose` over the items 1 to 3, writing which branch each takes, with the tests given. */
function chooseTemplate(first: string, second: string): string {
  return rootTemplate(`<xsl:for-each select="1 to 3"><xsl:choose>
    <xsl:when test="${first}">a</xsl:when><xsl:when test="${second}">b</xsl:when><xsl:otherwise>c</xsl:otherwise>
  </xsl:choose></xsl:for-each>`);
}

describe('xsl:choose (XSLT §8.2)', () => {
  it('runs the body of the first test that holds, else xsl:otherwise', () => {
    expect(transform(chooseTemplate('. = 1', '. le 2'))).toBe('abc');
  });

  it('awaits each async test in turn, and none after the one that holds', async () => {
    expect(await transformWithPromises(chooseTemplate('w:wait(. = 1)', '. = 2'))).toBe('abc');
    expect(await transformWithPromises(chooseTemplate('. = 1', 'w:wait(. = 2)'))).toBe('abc');
    expect(await transformWithPromises(chooseTemplate('w:wait(true())', 'error()'))).toBe('aaa');
  });

  it('asks a test that cannot wait for its truth alone, beside one that is async', async () => {
    const trueByFirstNode = "json-to-xml('[1, 2]')//*:number[. = 1 or error()]";
    expect(await transformWithPromises(chooseTemplate(trueByFirstNode, 'w:wait(true())'))).toBe('aaa');
    expect(await transformWithPromises(chooseTemplate('w:wait(false())', trueByFirstNode))).toBe('bbb');
  });

  it('evaluates async tests in turn when none is pending', async () => {
    const declarations = chooseTemplate('w:wait(. = 1)', 'w:wait(. = 2)');
    expect(await transformWithPromises(declarations, '<doc/>', WITHOUT_PROMISES)).toBe('abc');
  });

  it('runs nothing when no test holds and there is no xsl:otherwise', () => {
    expect(transform(rootTemplate('[<xsl:choose><xsl:when test="false()">a</xsl:when></xsl:choose>]'))).toBe('[]');
  });

  it.each([
    ['xsl:when', '<xsl:choose><xsl:when test="(w:wait(1), 2)"><e/></xsl:when></xsl:choose>'],
    [
      'a later xsl:when',
      '<xsl:choose><xsl:when test="w:wait(())"/><xsl:when test="(w:wait(1), 2)"><e/></xsl:when></xsl:choose>',
    ],
    ['xsl:if', '<xsl:if test="(w:wait(1), 2)"><e/></xsl:if>'],
    [
      'xsl:when that selects',
      '<xsl:choose><xsl:when test="(w:wait(1), 2)"><xsl:sequence select="1"/></xsl:when></xsl:choose>',
    ],
    [
      'a later xsl:when that selects',
      '<xsl:choose><xsl:when test="w:wait(())"/><xsl:when test="(w:wait(1), 2)"><xsl:sequence select="1"/></xsl:when></xsl:choose>',
    ],
  ])('locates FORG0006 for an async test of %s as a synchronous run does', async (_name, body) => {
    const declarations = `<xsl:function name="w:choose">\n${body}</xsl:function>${rootTemplate('<xsl:sequence select="w:choose()"/>')}`;
    const error = errorOf(() => transform(PAUSE_DECLARATIONS + declarations, '<doc/>', WITHOUT_PROMISES));
    expect(error).toMatchObject({ code: 'FORG0006', attribute: 'test' });
    const { message, location } = error as XsltException;
    const expected = { message, location, attribute: 'test' };
    await expect(transformWithPromises(declarations)).rejects.toMatchObject(expected);
    await expect(transformWithPromises(declarations, '<doc/>', WITHOUT_PROMISES)).rejects.toMatchObject(expected);
  });

  it('locates an error of the branch it runs at the instruction that raised it', () => {
    const declarations = rootTemplate(`<xsl:choose><xsl:when test="true()">
<xsl:element name="{'1bad'}"/></xsl:when></xsl:choose>`);
    const line = lineOf(declarations, '1bad');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE0820', line]);
  });
});

/** An async test that records whether its truth or its whole value is read. */
class RecordingTest extends Expression {
  readonly calls: string[] = [];

  constructor() {
    super(StaticTypes.ANY_ITEMS, READS_NOTHING);
    this.isAsync = true;
  }

  evaluate(): XdmValue {
    this.calls.push('value');
    return new SingletonSequence(XdmAtomicValue.boolean(true));
  }

  override effectiveBooleanValue(): boolean {
    this.calls.push('truth');
    return true;
  }
}

describe('xsl:choose in a synchronous run', () => {
  it('asks an async test for its effective boolean value, not its whole value', async () => {
    const test = new RecordingTest();
    await new ChooseInstruction(undefined, [test], [NO_OP], NO_OP).run(
      createDynamicContext(SYNCHRONOUS),
      DROPPING_OUTPUT
    );
    expect(test.calls).toEqual(['truth']);
  });
});
