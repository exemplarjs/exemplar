import { describe, expect, it } from 'vitest';
import { codeOf, transform } from '../../helpers/transform.ts';

/** Items `i` with a group `g` and a value `v`: a number, text that is no number, `NaN`, or none. */
const ITEMS = '<r><i g="b" v="10"/><i g="a" v="x"/><i g="a" v="9"/><i g="b"/><i g="a" v="-1"/><i g="b" v="NaN"/></r>';

/** The items of `ITEMS`, each as `g:v`, in the order some `xsl:sort` elements put them. */
function sortedItems(sorts: string): string {
  return transform(
    `<xsl:output method="text"/><xsl:template match="/">
      <xsl:variable name="sorted" as="element()*"><xsl:perform-sort select="//i">${sorts}</xsl:perform-sort></xsl:variable>
      <xsl:value-of select="$sorted ! (@g || ':' || @v)" separator="|"/></xsl:template>`,
    ITEMS
  );
}

/** The values of an expression, in the order some `xsl:sort` elements put them. */
function sortedValues(select: string, sorts = '<xsl:sort/>'): string {
  return transform(
    `<xsl:output method="text"/><xsl:template match="/">
      <xsl:value-of separator="|"><xsl:perform-sort select="${select}">${sorts}</xsl:perform-sort></xsl:value-of></xsl:template>`
  );
}

describe('sort key values (XSLT §13.1.2)', () => {
  it('put empty keys first, then NaN, then numbers, keeping equal keys in their order', () => {
    expect(sortedItems('<xsl:sort select="@v" data-type="number"/>')).toBe('b:|a:x|b:NaN|a:-1|a:9|b:10');
  });

  it('put empty keys and NaN last when descending, still keeping equal keys in their order', () => {
    expect(sortedItems('<xsl:sort select="@v" data-type="number" order="descending"/>')).toBe(
      'b:10|a:9|a:-1|a:x|b:NaN|b:'
    );
  });

  it('compare untyped values as strings without a data type', () => {
    expect(sortedItems('<xsl:sort select="@v"/>')).toBe('b:|a:-1|b:10|a:9|b:NaN|a:x');
  });

  it('convert keys to strings with data-type="text"', () => {
    expect(sortedItems('<xsl:sort select="number(@v)" data-type="text"/>')).toBe('a:-1|b:10|a:9|a:x|b:|b:NaN');
  });

  it('convert keys as fn:number does with data-type="number": NaN for a value that is no number', () => {
    expect(sortedValues("(true(), xs:date('2020-01-01'), false())", '<xsl:sort data-type="number"/>')).toBe(
      '2020-01-01|false|true'
    );
  });

  it('order by the next key the items that the first key finds equal', () => {
    expect(sortedItems('<xsl:sort select="@g"/><xsl:sort select="@v" data-type="number" order="descending"/>')).toBe(
      'a:9|a:-1|a:x|b:10|b:NaN|b:'
    );
  });

  it("compare in their own types when data-type is a prefixed QName (exemplar's choice)", () => {
    expect(sortedValues('(3, 20, 1)', `<xsl:sort data-type="{'xs:other'}"/>`)).toBe('1|3|20');
  });

  it("compare numbers of different types pair by pair in their own types, even with a double among them (exemplar's choice)", () => {
    expect(sortedValues('(9007199254740993, 9007199254740992, 9007199254740992e0)')).toBe(
      '9007199254740992|9007199254740993|9.007199254740992E15'
    );
    expect(sortedValues('(0.10000000000000000001, 0.1, 1e-1)')).toBe('0.1|0.10000000000000000001|0.1');
  });
});

describe('sort keys that cannot be ordered (XSLT §13.1.2)', () => {
  it('raise XTDE1030 for values of types that cannot be compared, or that have no order', () => {
    expect(codeOf(() => sortedValues("(1, 'a')"))).toBe('XTDE1030');
    expect(codeOf(() => sortedValues("(xs:duration('P1D'), xs:duration('PT1H'))"))).toBe('XTDE1030');
  });

  it('raise XTTE1020 for a key of more than one item', () => {
    expect(codeOf(() => sortedItems('<xsl:sort select="(@g, @g)"/>'))).toBe('XTTE1020');
  });

  it("are not evaluated for a single item (exemplar's choice)", () => {
    expect(sortedValues('1', '<xsl:sort select="(1, 2)"/>')).toBe('1');
  });
});

describe('the attributes of xsl:sort written as value templates (XSLT §13.1)', () => {
  it('are evaluated with the focus of the instruction, not of each item', () => {
    const order = `{if (. instance of document-node()) then 'descending' else 'ascending'}`;
    expect(sortedItems(`<xsl:sort select="@v" data-type="number" order="${order}"/>`)).toBe(
      'b:10|a:9|a:-1|a:x|b:NaN|b:'
    );
  });

  it('raise XTDE0030 for an order, data type or stable value a sort key cannot have', () => {
    expect(codeOf(() => sortedItems(`<xsl:sort select="@v" order="{'up'}"/>`))).toBe('XTDE0030');
    expect(codeOf(() => sortedItems(`<xsl:sort select="@v" data-type="{'other'}"/>`))).toBe('XTDE0030');
    expect(codeOf(() => sortedItems(`<xsl:sort select="@v" stable="{'maybe'}"/>`))).toBe('XTDE0030');
  });

  it('are evaluated at run time, even with no item to sort', () => {
    expect(codeOf(() => sortedValues('()', `<xsl:sort order="{'up'}"/>`))).toBe('XTDE0030');
    expect(codeOf(() => sortedValues('()', '<xsl:sort collation="urn:none"/>'))).toBe('XTDE1035');
  });
});
