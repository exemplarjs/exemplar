import { describe, expect, it } from 'vitest';
import { codeOf, rootTemplate, transform, transformWithPromises } from '../../helpers/transform.ts';

describe('xsl:iterate parameters (XSLT §7.2)', () => {
  it('make every new value from the values of the item before, then keep them for xsl:on-completion', () => {
    const body = `<xsl:iterate select="1 to 4"><xsl:param name="sum" select="0"/><xsl:param name="before" select="-1"/>
      <xsl:on-completion select="$sum, $before"/>
      <xsl:next-iteration><xsl:with-param name="sum" select="$sum + ."/><xsl:with-param name="before" select="$sum"/></xsl:next-iteration></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('10 6');
  });

  it('take their first values in turn, each with the focus of xsl:iterate, not of its first item', () => {
    const body = `<xsl:iterate select="doc/a"><xsl:param name="first" select="name(.)"/><xsl:param name="second" select="$first || '!'"/>
      <xsl:value-of select="$second"/></xsl:iterate>`;
    expect(transform(rootTemplate(body), '<doc><a/></doc>')).toBe('!');
  });

  it('keep their values for an item whose run evaluates no xsl:next-iteration', () => {
    const body = `<xsl:iterate select="1 to 3"><xsl:param name="p" select="0"/>
      <xsl:value-of select="$p"/><xsl:if test=". = 1"><xsl:next-iteration><xsl:with-param name="p" select="5"/></xsl:next-iteration></xsl:if></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('055');
  });

  it('start afresh each time the instruction runs, in a function called again', () => {
    const declarations = `<xsl:function name="f:product"><xsl:param name="n"/><xsl:iterate select="1 to $n">
      <xsl:param name="product" select="1"/><xsl:on-completion select="$product"/>
      <xsl:next-iteration><xsl:with-param name="product" select="$product * ."/></xsl:next-iteration></xsl:iterate></xsl:function>
      ${rootTemplate('<xsl:value-of select="f:product(5), f:product(3)"/>')}`;
    expect(transform(declarations)).toBe('120 6');
  });

  it('await async first and next values', async () => {
    const body = `<xsl:iterate select="1 to 3"><xsl:param name="sum" select="w:wait(0)"/><xsl:on-completion select="$sum"/>
      <xsl:next-iteration><xsl:with-param name="sum" select="w:wait($sum + .)"/></xsl:next-iteration></xsl:iterate>`;
    expect(await transformWithPromises(rootTemplate(body))).toBe('6');
  });
});

describe('xsl:break and xsl:on-completion (XSLT §7.2)', () => {
  it('leave the iteration with what xsl:break gives, in the focus of the item it breaks at, and no xsl:on-completion', () => {
    const body = `<xsl:iterate select="1 to 5"><xsl:on-completion select="'done'"/><xsl:value-of select="."/>
      <xsl:if test=". = 3"><xsl:break select="'|', position(), last()"/></xsl:if></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('123| 3 5');
  });

  it('run xsl:on-completion with the initial values for no items', () => {
    const body = `<xsl:iterate select="()"><xsl:param name="p" select="7"/><xsl:on-completion select="$p"/><xsl:value-of select="."/></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('7');
  });

  it('give xsl:on-completion no focus', () => {
    const body = `<xsl:iterate select="1, 2"><xsl:on-completion select="position()"/></xsl:iterate>`;
    expect(codeOf(() => transform(rootTemplate(body)))).toBe('XPDY0002');
  });

  it('leave only the innermost iteration, which runs again for each item of the outer one', () => {
    const body = `<xsl:iterate select="1 to 2"><xsl:on-completion select="'done'"/>
      <xsl:iterate select="1 to 3"><xsl:value-of select="."/><xsl:if test=". = 2"><xsl:break/></xsl:if></xsl:iterate>;</xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('12;12;done');
  });

  it('do not leave the iteration when an error making the result of xsl:break is caught', () => {
    const body = `<xsl:iterate select="1 to 3"><xsl:on-completion select="'done'"/>
      <xsl:try><xsl:break select="if (. = 1) then error() else 'broke'"/><xsl:catch>caught;</xsl:catch></xsl:try></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('caught;broke');
  });

  it('leave the iteration from xsl:catch', () => {
    const body = `<xsl:iterate select="1 to 5"><xsl:on-completion select="'done'"/><xsl:value-of select="."/>
      <xsl:try select="if (. = 2) then error() else ()"><xsl:catch><xsl:break select="'!'"/></xsl:catch></xsl:try></xsl:iterate>`;
    expect(transform(rootTemplate(body))).toBe('12!');
  });

  it('await the items, the body and xsl:on-completion when they are async', async () => {
    const body = `<xsl:iterate select="w:wait(1 to 4)"><xsl:on-completion select="w:wait('done')"/>
      <xsl:value-of select="w:wait(.)"/><xsl:if test=". = 9"><xsl:break/></xsl:if></xsl:iterate>`;
    expect(await transformWithPromises(rootTemplate(body))).toBe('1234done');
  });
});
