import { describe, expect, it } from 'vitest';
import { transform } from '../../helpers/transform.ts';

/** An empty document in the variable `empty`. */
const EMPTY_DOCUMENT = '<xsl:variable name="empty" as="document-node()"><xsl:document/></xsl:variable>';

/** The adaptive serialization of what `xsl:where-populated` keeps of `select`, the items separated by `|`. */
function wherePopulatedOf(select: string): string {
  return transform(`<xsl:output method="adaptive" item-separator="|"/>
    <xsl:template match="/">${EMPTY_DOCUMENT}<xsl:where-populated><xsl:sequence select="${select}"/></xsl:where-populated></xsl:template>`);
}

describe('xsl:where-populated (XSLT §8.4.1)', () => {
  it('drops elements and documents without children, though they have attributes', () => {
    const select = `parse-xml('&lt;a x=&quot;1&quot;/&gt;')/*, parse-xml('&lt;b&gt;&lt;c/&gt;&lt;/b&gt;')/*, $empty`;
    expect(wherePopulatedOf(select)).toBe('<b><c/></b>');
  });

  it('drops other nodes whose string value is empty, keeping whitespace', () => {
    const select = `parse-xml('&lt;a x=&quot;&quot; y=&quot; &quot;&gt;&lt;!----&gt;&lt;/a&gt;')/a/(@*, comment())`;
    expect(wherePopulatedOf(select)).toBe('y=" "');
  });

  it('drops atomic values whose string is empty, empty maps, and arrays of only empty items', () => {
    expect(wherePopulatedOf("'', 0, xs:hexBinary(''), map {}, map { 1: 2 }, [], ['', []], ['', 'a'], abs#1")).toBe(
      '0|map{1:2}|["","a"]|fn:abs#1'
    );
  });
});
