import { test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A row: what it shows, the attributes of an `xsl:number`, and what it writes. */
type Row = [name: string, attributes: string, expected: string];

describe('xsl:number with a value (XSLT §12.2)', () => {
  test.for<Row>([
    ['writes decimal numbers by default', 'value="w:wait(12)"', '12'],
    ['writes numbers with leading zeros', 'value="7" format="001"', '007'],
    ['writes letters', 'value="28" format="a"', 'ab'],
    ['writes by the format its value template gives', `value="28" format="{'a'}"`, 'ab'],
    ['writes upper-case letters', 'value="3" format="A"', 'C'],
    ['writes roman numerals', 'value="1999" format="i"', 'mcmxcix'],
    ['writes upper-case roman numerals', 'value="14" format="I"', 'XIV'],
    ['writes words', 'value="21" format="w"', 'twenty-one'],
    ['writes title-case words', 'value="3" format="Ww"', 'Three'],
    ['writes ordinals', 'value="2" format="1" ordinal="yes"', '2nd'],
    [
      'writes roman numerals for i when letter-value is traditional',
      'value="4" format="i" letter-value="traditional"',
      'iv',
    ],
    [
      'writes letters from i for i when letter-value is alphabetic',
      'value="w:wait((1, 4, 9))" format="i" letter-value="alphabetic"',
      'i.l.q',
    ],
    [
      'writes letters from I for I when letter-value is alphabetic',
      'value="4" format="I" letter-value="alphabetic"',
      'L',
    ],
    ['takes letter-value from its value template', `value="4" format="i" letter-value="{'alpha' || 'betic'}"`, 'l'],
    ['applies letter-value to each token of the format', 'value="2, 3" format="1.i" letter-value="alphabetic"', '2.k'],
    [
      'writes letters for i with letter-value alphabetic and ordinal',
      'value="4" format="i" letter-value="alphabetic" ordinal="yes"',
      'l',
    ],
    ['keeps words when letter-value is alphabetic', 'value="4" format="w" letter-value="alphabetic"', 'four'],
    ['writes in the language lang gives as it runs', `value="3" format="w" lang="{'en'}"`, 'three'],
    ['writes in its own language for an empty lang (§12.3)', 'value="3" format="w" lang=""', 'three'],
    ['writes in its own language for an empty lang it computes (§12.3)', `value="3" format="w" lang="{''}"`, 'three'],
    ['keeps letters when letter-value is traditional', 'value="4" format="a" letter-value="traditional"', 'd'],
    [
      'writes several values with the separators of the format',
      'value="w:wait((1, 2, 3))" format="(1.a.i)"',
      '(1.b.iii)',
    ],
    [
      'puts a dot between values when the format has one token, keeping its suffix',
      'value="1, 2, 3" format="1-"',
      '1.2.3-',
    ],
    ['groups digits', 'value="1234567" grouping-separator="," grouping-size="3"', '1,234,567'],
    ['groups digits by a semicolon', 'value="1234567" grouping-separator=";" grouping-size="3"', '1;234;567'],
    [
      "groups digits by a size written with whitespace around it (exemplar's choice)",
      'value="1234" grouping-separator="," grouping-size=" 2 "',
      '12,34',
    ],
    ['groups digits by a size it computes', `value="1234" grouping-separator="," grouping-size="{'+2'}"`, '12,34'],
    [
      'writes no separator for a size that is not positive (§12.3)',
      'value="1234" grouping-separator="," grouping-size="-1"',
      '1234',
    ],
    ['rounds a value that is not an integer', 'value="2.5"', '3'],
    // §12.2 converts through a double; the suite's number-0111 expects integers kept exact, so exemplar keeps every digit.
    [
      "keeps every digit of a long value written as a string (exemplar's choice)",
      `value="'12345678901234567890'"`,
      '12345678901234567890',
    ],
    [
      "keeps every digit of a long value given as an xs:integer (exemplar's choice)",
      `value="xs:integer('12345678901234567890')"`,
      '12345678901234567890',
    ],
    [
      "keeps every digit of a value one past the largest integer a double holds exactly (exemplar's choice)",
      'value="9007199254740993"',
      '9007199254740993',
    ],
    ['starts at the number start-at gives', 'value="1, 2" start-at="0"', '0.1'],
    [
      'raises no error for a format token that mixes digit families when no number is written with it',
      'value="5" format="1.1\u0661"',
      '5',
    ],
  ])('%s', async ([_, attributes, expected], { run }) => {
    expect(await run(textRootTemplate(`<xsl:number ${attributes}/>`))).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTDE0980 for a negative value', 'value="w:wait(-1)"', 'XTDE0980'],
    ['XTDE0980 for a value that is no number', 'value="number(\'x\')"', 'XTDE0980'],
    ['XTDE0980 for an infinite value, which no integer is (§12.2)', 'value="1 div 0e0"', 'XTDE0980'],
    ['XTSE0020 for a letter-value it cannot have', 'value="1" letter-value="roman"', 'XTSE0020'],
    ['XTSE0975 for a value with an attribute that counts', 'value="1" level="any"', 'XTSE0975'],
    ['XTSE0020 for a start-at that is no list of integers', 'value="1" start-at="x"', 'XTSE0020'],
    [
      'XTDE0030 for a start-at it computes that is no list of integers (§12.1)',
      `value="1" start-at="{'x'}"`,
      'XTDE0030',
    ],
    ['XTDE0030 for a start-at it computes with no integer (§12.1)', `value="1" start-at="{''}"`, 'XTDE0030'],
    [
      'XTSE0020 for a start-at whose integers a no-break space separates, which is no XML whitespace',
      'value="1" start-at="&#xA0;1"',
      'XTSE0020',
    ],
    ['XTSE0020 for a lang that is no language tag (§2.14)', 'value="1" lang="1 x"', 'XTSE0020'],
    ['XTDE0030 for a lang that is no language tag as it runs', `value="1" lang="{'1 x'}"`, 'XTDE0030'],
    [
      'XTSE0020 for a grouping-size that is no integer (§12.3)',
      'value="1" grouping-separator="," grouping-size="x"',
      'XTSE0020',
    ],
    [
      'XTSE0020 for a grouping-size that is no integer, given alone (§12.3)',
      'value="1" grouping-size="2.5"',
      'XTSE0020',
    ],
    [
      'XTDE0030 for a grouping-size it computes that is no integer (§12.3)',
      `value="1" grouping-separator="," grouping-size="{'x'}"`,
      'XTDE0030',
    ],
    ['XTDE0030 for a grouping-size it computes with no integer (§12.3)', `value="1" grouping-size="{''}"`, 'XTDE0030'],
    ['XTDE0030 for a letter-value it cannot have as it runs', `value="1" letter-value="{'roman'}"`, 'XTDE0030'],
    [
      'FODF1310 for a format token that mixes digit families, once a number is written with it',
      'value="5, 6" format="1.1\u0661"',
      'FODF1310',
    ],
  ])('raises %s', async ([_, attributes, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(`<xsl:number ${attributes}/>`))).toBe(code);
  });
});

describe('xsl:number counting nodes (XSLT §12.3)', () => {
  const LIST = '<l><i/><j/><i k="1"><i/><i/></i><i/><x a="1"/></l>';
  /** Declarations that write an `xsl:number` with the attributes given for each node selected, in the order selected. */
  const numberEachTemplate = (attributes: string, select = '//i', declarations = '') =>
    textRootTemplate(
      `<xsl:for-each select="w:wait(${select})"><xsl:number ${attributes}/>,</xsl:for-each>`,
      declarations
    );

  test.for<[string, string, string, string]>([
    ['counts the siblings of the same name before each node, at level single', '', '//i', '1,2,1,2,3,'],
    ['counts the siblings the count pattern matches', 'count="*"', '//i', '1,3,1,2,4,'],
    ['counts at each level of ancestors, at level multiple', 'level="multiple" format="1.1"', '//i', '1,2,2.1,2.2,3,'],
    ['gives each node its number whatever order the nodes are numbered in', '', 'reverse(//i)', '3,2,1,2,1,'],
    ['counts the elements of each name separately', '', '//*[not(self::l)]', '1,1,2,1,2,3,1,'],
    ['numbers each attribute 1, as attributes have no siblings', 'count="@*"', '//@*', '1,1,'],
    ['numbers the node select gives', 'select="(//i)[last()]"', '//j', '3,'],
  ])('%s', async ([_, attributes, select, expected], { run }) => {
    expect(await run(numberEachTemplate(attributes, select), LIST)).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'counts only a node inside the innermost ancestor from matches, at level single',
      'count="ch" from="sec"',
      '1,,2,,',
    ],
    [
      'counts only the ancestors inside the innermost ancestor from matches, at level multiple',
      'level="multiple" count="ch|sec" from="sec" format="1.1"',
      '1,1,2,1,',
    ],
    [
      'writes only the prefix and suffix of the format for an empty place marker (§12.4)',
      'count="ch" from="sec" format="[1]"',
      '[1],[],[2],[],',
    ],
  ])('%s', async ([_, attributes, expected], { run }) => {
    const chapters = '<doc><ch><p/><sec><p/></sec></ch><ch><p/><sec><p/></sec></ch></doc>';
    expect(await run(numberEachTemplate(attributes, '//p'), chapters)).toBe(expected);
  });

  test('counts again when its pattern reads a variable', async ({ run }) => {
    const wanted = '<xsl:variable name="wanted" select="\'i\'"/>';
    expect(await run(numberEachTemplate('count="*[local-name() = $wanted]"', '//i', wanted), LIST)).toBe('1,2,1,2,3,');
  });

  test('keeps a count for each parent, so nested siblings go on from their own', async ({ run }) => {
    const nested = '<s><s><s/><s/></s><s><s/><s/><s/></s><s/></s>';
    const nestedRuleStylesheet = (body: string, declarations = '') =>
      textRootTemplate(
        '<xsl:apply-templates select="s/s"/>',
        `${declarations}<xsl:template match="s">${body}<xsl:apply-templates select="w:wait(s)"/></xsl:template>`
      );
    expect(await run(nestedRuleStylesheet('<xsl:number/>,'), nested)).toBe('1,1,2,2,1,2,3,3,');
    expect(await run(nestedRuleStylesheet('<xsl:number level="multiple" format="1.1"/>,'), nested)).toBe(
      '1.1,1.1.1,1.1.2,1.2,1.2.1,1.2.2,1.2.3,1.3,'
    );
    const evens =
      '<xsl:template match="s[position() mod 2 = 0]" priority="2">e<xsl:apply-templates select="s"/></xsl:template>';
    expect(await run(nestedRuleStylesheet('o', evens), nested)).toBe('ooeeoeoo');
    const last =
      '<xsl:template match="s[position() = last()]" priority="2">l<xsl:apply-templates select="s"/></xsl:template>';
    expect(await run(nestedRuleStylesheet('o', last), nested)).toBe('ooloooll');
  });

  test.for<[string, string, string]>([
    [
      'XTTE0990 for a context item that is not a node',
      '<xsl:for-each select="1"><xsl:number/></xsl:for-each>',
      'XTTE0990',
    ],
    ['XTTE1000 for a select of more than one node', '<xsl:number select="//i"/>', 'XTTE1000'],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body), LIST)).toBe(code);
  });
});

describe('xsl:number at level any (XSLT §12.3)', () => {
  test.for<[string, string, string, string]>([
    [
      'numbers an attribute after its element, and a text node by the text nodes before it',
      '<book><note id="a"/><p>one</p><note id="b">two</note></book>',
      `<xsl:for-each select="//note/@id"><xsl:number level="any" count="note"/>,</xsl:for-each>|<xsl:for-each select="//text()"><xsl:number level="any"/>,</xsl:for-each>`,
      '1,2,|1,2,',
    ],
    [
      'counts the nodes its patterns name, starting again at each from',
      '<book><ch><p/><note/><x><note/></x></ch><ch><note/><p/><note/></ch><?note?><note/></book>',
      `<xsl:for-each select="//note | //p"><xsl:value-of select="name()"/><xsl:number level="any" count="note" from="ch"/>,</xsl:for-each>`,
      'p,note1,note2,note1,p1,note2,note3,',
    ],
    [
      'counts the elements of the name of the node without a count pattern',
      '<book><ch><p/><note/><x><note/></x></ch><ch><note/><p/><note/></ch><?note?><note/></book>',
      `<xsl:for-each select="//note | //p"><xsl:number level="any"/>,</xsl:for-each>`,
      '1,1,2,3,2,4,5,',
    ],
    [
      'counts the nodes a pattern matches when it names no element or reads a variable',
      '<book><ch><p/><note/><!--c--></ch><ch><note/><p/></ch></book>',
      `<xsl:for-each select="//note"><xsl:number level="any" count="*[not(self::book)] | comment()"/>,</xsl:for-each>|<xsl:for-each select="//note"><xsl:number level="any" count="note[$skip = 'p'] | p[$skip = 'none']"/>,</xsl:for-each>`,
      '3,6,|1,2,',
    ],
  ])('%s', async ([_, source, body, expected], { run }) => {
    const declarations = `<xsl:variable name="skip" select="'p'"/>`;
    expect(await run(textRootTemplate(body, declarations), source)).toBe(expected);
  });
});
