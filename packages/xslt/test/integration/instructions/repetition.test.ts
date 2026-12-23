import { test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source of items with prices. */
const SOURCE = '<doc><i p="3">a</i><i p="4">b</i><i p="5">c</i></doc>';

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:for-each (XSLT §7.1)', () => {
  test.for<Row>([
    [
      'runs its content in the order its sort gives, choosing in it with xsl:if and xsl:choose',
      `<xsl:for-each select="w:wait(doc/i)"><xsl:sort select="@p" data-type="number" order="descending"/><xsl:if test="position() > 1">,</xsl:if>
        <xsl:choose><xsl:when test="@p > 4">big</xsl:when><xsl:otherwise>small</xsl:otherwise></xsl:choose><xsl:value-of select="."/></xsl:for-each>`,
      'bigc,smallb,smalla',
    ],
    [
      'runs its content with each item as the context, in order',
      '<xsl:for-each select="w:wait(doc/i)"><xsl:value-of select="., position(), last()"/>;</xsl:for-each>',
      'a 1 3;b 2 3;c 3 3;',
    ],
    [
      'takes atomic values as the context item',
      '<xsl:for-each select="w:wait(1 to 3)"><xsl:value-of select=". * 2"/></xsl:for-each>',
      '246',
    ],
    ['gives nothing for no items', '<xsl:for-each select="w:wait(())">x</xsl:for-each>', ''],
    [
      'makes current() the item of the iteration in a predicate',
      '<xsl:for-each select="doc/i"><xsl:value-of select="count(//i[@p &lt; current()/@p])"/></xsl:for-each>',
      '012',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body), SOURCE)).toBe(expected);
  });

  test('raises XPTY0020 for a path step from an atomic context item', async ({ run }) => {
    expect(
      await run.codeOf(
        textRootTemplate('<xsl:for-each select="1"><xsl:value-of select="w:wait(child::x)"/></xsl:for-each>'),
        SOURCE
      )
    ).toBe('XPTY0020');
  });
});

describe('xsl:iterate (XSLT §7.2)', () => {
  test.for<Row>([
    [
      'passes parameters from one iteration to the next, and gives them to xsl:on-completion',
      `<xsl:iterate select="doc/i"><xsl:param name="total" select="0"/>
        <xsl:on-completion><xsl:value-of select="'total', $total"/></xsl:on-completion>
        <xsl:value-of select="w:wait(.), $total"/>;<xsl:next-iteration><xsl:with-param name="total" select="$total + @p"/></xsl:next-iteration></xsl:iterate>`,
      'a 0;b 3;c 7;total 12',
    ],
    [
      'converts the values it passes to the types the parameters declare',
      `<xsl:iterate select="doc/i"><xsl:param name="last" as="xs:integer" select="0"/>
        <xsl:on-completion><xsl:value-of select="$last instance of xs:integer, $last"/></xsl:on-completion>
        <xsl:next-iteration><xsl:with-param name="last" select="w:wait(@p)"/></xsl:next-iteration></xsl:iterate>`,
      'true 5',
    ],
    [
      'stops at xsl:break, giving what its select gives and not running xsl:on-completion',
      `<xsl:iterate select="doc/i"><xsl:on-completion>done</xsl:on-completion>
        <xsl:choose><xsl:when test="w:wait(@p = 4)"><xsl:break select="'stop'"/></xsl:when><xsl:otherwise><xsl:value-of select="."/></xsl:otherwise></xsl:choose></xsl:iterate>`,
      'astop',
    ],
    [
      'stops at xsl:break with content',
      `<xsl:iterate select="doc/i"><xsl:value-of select="."/><xsl:if test="w:wait(position() = 2)"><xsl:break>[<xsl:value-of select="."/>]</xsl:break></xsl:if></xsl:iterate>`,
      'ab[b]',
    ],
    [
      'keeps a parameter it is not given a new value for',
      '<xsl:iterate select="1 to 3"><xsl:param name="p" select="\'p\'"/><xsl:value-of select="$p"/></xsl:iterate>',
      'ppp',
    ],
    [
      'runs xsl:on-completion with no context item for no items',
      '<xsl:iterate select="w:wait(())"><xsl:on-completion select="\'none\'"/></xsl:iterate>',
      'none',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body), SOURCE)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'XTTE0590 for a value its parameter cannot take',
      '<xsl:iterate select="doc/i"><xsl:param name="n" as="xs:integer" select="0"/><xsl:next-iteration><xsl:with-param name="n" select="w:wait(string(.))"/></xsl:next-iteration></xsl:iterate>',
      'XTTE0590',
    ],
    [
      'XTSE3130 for a value given to no parameter',
      '<xsl:iterate select="1"><xsl:next-iteration><xsl:with-param name="none" select="1"/></xsl:next-iteration></xsl:iterate>',
      'XTSE3130',
    ],
    [
      'XTSE3120 for xsl:next-iteration that is not last',
      '<xsl:iterate select="1"><xsl:next-iteration/>x</xsl:iterate>',
      'XTSE3120',
    ],
    ['XTSE3120 for xsl:break that is not last', '<xsl:iterate select="1"><xsl:break/>x</xsl:iterate>', 'XTSE3120'],
    [
      'XTSE3520 for a parameter with no value its type allows',
      '<xsl:iterate select="1"><xsl:param name="n" as="xs:integer"/><xsl:value-of select="$n"/></xsl:iterate>',
      'XTSE3520',
    ],
    [
      'XPDY0002 for the context item in xsl:on-completion',
      '<xsl:iterate select="1"><xsl:on-completion select="w:wait(.)"/></xsl:iterate>',
      'XPDY0002',
    ],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body), SOURCE)).toBe(code);
  });
});
