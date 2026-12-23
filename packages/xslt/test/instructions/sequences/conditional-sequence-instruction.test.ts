import { describe, expect, it } from 'vitest';
import {
  errorOf,
  lineOf,
  WITHOUT_PROMISES,
  rootTemplate,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

/** An empty document in the variable `empty`, and zero-length text and a space as text in `nothing` and `space`. */
const NODE_VARIABLES = `<xsl:variable name="empty" as="document-node()"><xsl:document/></xsl:variable>
  <xsl:variable name="nothing" as="text()"><xsl:value-of select="''"/></xsl:variable>
  <xsl:variable name="space" as="text()"><xsl:value-of select="' '"/></xsl:variable>`;

/** The serialized element `r` whose content is `select`, then an `xsl:on-non-empty` giving `[` and an `xsl:on-empty` giving `empty`. */
function conditionalContentOf(select: string): string {
  return transform(
    rootTemplate(`${NODE_VARIABLES}<r><xsl:on-non-empty select="'['"/><xsl:sequence select="${select}"/>
    <xsl:on-empty select="'empty'"/></r>`)
  );
}

describe('xsl:on-empty and xsl:on-non-empty (XSLT §8.4.2, §8.4.3)', () => {
  it('count as vacuous empty text, empty strings, documents without children, and arrays of only those', () => {
    const vacuous = "$nothing, '', xs:untypedAtomic(''), $empty, [], ['', ['']]";
    expect(conditionalContentOf(vacuous)).toBe('<r>empty</r>');
  });

  it('count anything else as content, running each xsl:on-non-empty in its place', () => {
    expect(conditionalContentOf("'a'")).toBe('<r>[ a</r>');
    expect(conditionalContentOf("['', 'a']")).toBe('<r>[  a</r>');
    expect(conditionalContentOf("parse-xml('&lt;e/&gt;')/e")).toBe('<r>[<e/></r>');
    expect(conditionalContentOf('$space')).toBe('<r>[ </r>');
  });

  it('give the result of an xsl:on-empty that runs alone, without the vacuous items before it', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="made" as="item()*">
      <xsl:sequence select="''"/><xsl:on-empty select="1"/></xsl:variable><xsl:value-of select="count($made)"/></xsl:template>`;
    expect(transform(declarations)).toBe('1');
  });

  it('keep vacuous items where there is no xsl:on-empty', () => {
    const declarations = `<xsl:template match="/"><xsl:variable name="made" as="item()*">
      <xsl:sequence select="''"/><xsl:on-non-empty select="1"/></xsl:variable><xsl:value-of select="count($made)"/></xsl:template>`;
    expect(transform(declarations)).toBe('1');
  });

  it('await async content in an async run, and read it synchronously in a synchronous one', async () => {
    const declarations = rootTemplate(`<r><xsl:sequence select="w:wait('')"/>
      <xsl:on-empty select="'empty'"/></r>`);
    expect(await transformWithPromises(declarations)).toBe('<r>empty</r>');
    expect(transform(PAUSE_DECLARATIONS + declarations, '<doc/>', WITHOUT_PROMISES)).toBe('<r>empty</r>');
  });

  it('pass on an error adding content raises, located at the instruction that added it', () => {
    const declarations = rootTemplate(`<r><c/>
      <xsl:attribute name="a"/><xsl:on-empty select="'empty'"/></r>`);
    const line = lineOf(declarations, '<xsl:attribute');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE0410', line]);
  });
});
