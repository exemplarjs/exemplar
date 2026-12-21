import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { Expression, READS_NOTHING, StaticTypes, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { ChooseInstruction } from '@/instructions/control/choose-instruction';
import { NO_OP } from '@/instructions/instruction';
import { createDynamicContext, DROPPING_OUTPUT } from '../../helpers/expressions.ts';
import { errorOf, lineOf, rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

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
  });

  it('runs nothing when no test holds and there is no xsl:otherwise', () => {
    expect(transform(rootTemplate('[<xsl:choose><xsl:when test="false()">a</xsl:when></xsl:choose>]'))).toBe('[]');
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
