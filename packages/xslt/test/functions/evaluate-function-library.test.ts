import { describe, expect, it } from 'vitest';
import { codeOf, rootTemplate, transform } from '../helpers/transform.ts';

/** A private and a public function `f:p`, of arities 0 and 1. */
const FUNCTIONS = `<xsl:function name="f:p" visibility="private"><xsl:sequence select="'private'"/></xsl:function>
  <xsl:function name="f:p" visibility="public"><xsl:param name="a"/><xsl:sequence select="'public'"/></xsl:function>`;

/** What `xsl:evaluate` gives for an expression, in a stylesheet with `FUNCTIONS`. */
function evaluated(xpath: string): string {
  return transform(FUNCTIONS + rootTemplate(`<xsl:evaluate xpath="${xpath}"/>`));
}

describe('the functions xsl:evaluate can call (XSLT §10.4.1)', () => {
  it("are XPath's, XSLT's that F&O also defines, extension functions, and the package's that are not private", () => {
    const xpath = `'exists(doc#1), exists(transform#1), exists(Q{http://exslt.org/common}node-set#1), f:p(1)'`;
    expect(evaluated(xpath)).toBe('true true true public');
  });

  it("are not private or unknown functions, nor XSLT's own in the standard namespace: XTDE3160 for a call to one", () => {
    const calls = ["'f:p()'", "'f:none()'", "'key#2'", "'current-group#0'", "'system-property#1'", "'document#1'"];
    expect(calls.map((xpath) => codeOf(() => evaluated(xpath)))).toEqual(calls.map(() => 'XTDE3160'));
  });
});
