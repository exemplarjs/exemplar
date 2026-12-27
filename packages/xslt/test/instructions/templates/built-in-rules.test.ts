import { describe, expect, it } from 'vitest';
import { codeOf, createCollectingListener, transform, transformWithPromises } from '../../helpers/transform.ts';

/** A source with an attribute, text, an element with no attributes, a comment and a processing instruction. */
const SOURCE = '<a x="X">t<b/><!--c--><?p d?></a>';

/** What a mode `m` with an `on-no-match` gives each kind of item, shown by the adaptive method; `b` and integers have rules. */
function itemsByRule(onNoMatch: string): string {
  return transform(
    `<xsl:output method="text"/><xsl:mode name="m" on-no-match="${onNoMatch}"/>
      <xsl:template match="b" mode="m">B</xsl:template>
      <xsl:template match=".[. instance of xs:integer]" mode="m">I</xsl:template>
      <xsl:template match="/">
        <xsl:variable name="items" as="item()*">
          <xsl:apply-templates select="a/@x, /, a/text(), 's', [2, 3], map{'k': 1}" mode="m"/>
        </xsl:variable>
        <xsl:value-of select="serialize($items, map{'method': 'adaptive', 'item-separator': '|'})"/>
      </xsl:template>`,
    SOURCE
  );
}

describe('the built-in template rules of each on-no-match (XSLT §6.7)', () => {
  it.each([
    ['text-only-copy', 'X|t|B|t|s|I|I'],
    ['shallow-copy', 'x="X"|<a x="X">tB<!--c--><?p d?></a>|t|"s"|[2,3]|map{"k":1}'],
    ['deep-copy', 'x="X"|<a x="X">t<b/><!--c--><?p d?></a>|t|"s"|[2,3]|map{"k":1}'],
    ['shallow-skip', 'B|I|I'],
    ['deep-skip', ''],
  ])('%s handles each kind of item as its built-in rule says', (onNoMatch, expected) => {
    expect(itemsByRule(onNoMatch)).toBe(expected);
  });

  it('fail raises XTDE0555 for an item no rule matches', () => {
    expect(codeOf(() => itemsByRule('fail'))).toBe('XTDE0555');
  });

  it.each([
    ['text-only-copy', 'P Q'],
    ['shallow-copy', '<a>P Q</a>'],
    ['shallow-skip', 'P Q'],
    ['deep-skip', ''],
  ])('%s passes on to the rules it applies the parameters it was given', (onNoMatch, expected) => {
    const declarations = `<xsl:mode on-no-match="${onNoMatch}"/>
      <xsl:template match="/" mode="start"><xsl:apply-templates select="/">
        <xsl:with-param name="p" select="'P'"/><xsl:with-param name="q" select="'Q'" tunnel="yes"/>
      </xsl:apply-templates></xsl:template>
      <xsl:template match="b"><xsl:param name="p"/><xsl:param name="q" tunnel="yes"/>
        <xsl:value-of select="$p, $q"/></xsl:template>`;
    expect(transform(declarations, '<a><b/></a>', { initialMode: 'start' })).toBe(expected);
  });

  it('deep-skip applies templates to the children of a document', () => {
    const declarations = `<xsl:mode on-no-match="deep-skip"/><xsl:template match="b">B</xsl:template>`;
    expect(transform(declarations, '<b/>')).toBe('B');
  });
});

describe('the attributes and children the shallow rules apply templates to (XSLT §6.7.3, §6.7.5)', () => {
  /** A rule for `b` that writes its position and the size of its sequence, in a mode with `on-no-match`. */
  const positions = (onNoMatch: string): string =>
    transform(
      `<xsl:mode on-no-match="${onNoMatch}"/>
        <xsl:template match="b">[<xsl:value-of select="position(), last()"/>]</xsl:template>`,
      '<a x="1" y="2"><b/></a>'
    );

  it('number the children from 1 for shallow-copy, apart from the attributes', () => {
    expect(positions('shallow-copy')).toBe('<a x="1" y="2">[1 1]</a>');
  });

  it('number an attribute a rule matches among all the attributes', () => {
    const declarations = `<xsl:mode on-no-match="shallow-copy"/>
      <xsl:template match="@y"><xsl:attribute name="at" select="position(), last()"/></xsl:template>`;
    expect(transform(declarations, '<a x="1" y="2" z="3"/>')).toBe('<a x="1" at="2 3" z="3"/>');
  });

  it.each([
    ['@a', ' n:a="2" b="3"'],
    ['@n:a', ' a="1" b="3"'],
    ['@*:a', ' b="3"'],
    ['@n:*', ' a="1" b="3"'],
    ['attribute(b)', ' a="1" n:a="2"'],
    ['b | @b', ' a="1" n:a="2"'],
    ['(b | @b)[true()]', ' a="1" n:a="2"'],
    ['(@a | @b)[true()]', ' n:a="2"'],
    ['@* except @a', ' a="1"'],
    ['*:r/@b[. = 3]', ' a="1" n:a="2"'],
    ['.[. instance of attribute()]', ''],
  ])('leave out of a shallow copy those an empty rule for %s matches', (pattern, copied) => {
    // An unprefixed attribute name is in no namespace, whatever the default for elements.
    const declarations = `<xsl:mode on-no-match="shallow-copy"/>
      <xsl:template match="${pattern}" xmlns:n="urn:n" xpath-default-namespace="urn:n"/>`;
    const start = '<r xmlns:n="urn:n"';
    expect(transform(declarations, `${start} a="1" n:a="2" b="3"/>`)).toBe(`${start}${copied}/>`);
  });

  it('are each warned of where the mode asks for it', () => {
    const { listener, warnings } = createCollectingListener();
    const declarations = `<xsl:mode on-no-match="shallow-copy" warning-on-no-match="yes"/>`;
    expect(transform(declarations, '<a x="1"/>', { listener })).toBe('<a x="1"/>');
    expect(warnings.map(({ message }) => message.split('matches ')[1])).toEqual([
      'a document node',
      'the element a',
      'the attribute x',
    ]);
  });

  it('number the children from 1 for shallow-skip, apart from the attributes', () => {
    expect(positions('shallow-skip')).toBe('[1 1]');
  });

  it('apply templates to the children once the async rules of the attributes have finished', async () => {
    const rules = `<xsl:template match="b">[<xsl:value-of select="position()"/>]</xsl:template>`;
    const skip = `<xsl:mode on-no-match="shallow-skip"/><xsl:template match="@*"><xsl:value-of select="w:wait(name())"/></xsl:template>${rules}`;
    await expect(transformWithPromises(skip, '<a x="1" y="2"><b/></a>')).resolves.toBe('xy[1]');
    const copy = `<xsl:mode on-no-match="shallow-copy"/><xsl:template match="@*"><xsl:attribute name="{name()}" select="w:wait(string(.))"/></xsl:template>${rules}`;
    await expect(transformWithPromises(copy, '<a x="1" y="2"><b/></a>')).resolves.toBe('<a x="1" y="2">[1]</a>');
  });
});
