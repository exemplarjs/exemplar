import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A source with two `a` elements, `1` and `2`. */
const SOURCE = '<doc><a>1</a><a>2</a></doc>';

/** Declarations whose template for the document node puts what a sequence constructor makes in an `out` element. */
const elementTemplate = (content: string) => `<xsl:template match="/"><out>${content}</out></xsl:template>`;

/** Declarations that write how many items a sequence constructor makes, then the string value of each, or its kind for a map or array. */
const sequenceTemplate = (content: string) => `<xsl:output method="text"/>
  <xsl:template match="/"><xsl:variable name="items" as="item()*">${content}</xsl:variable>
    <xsl:value-of select="count($items), $items ! (if (. instance of map(*)) then 'map' else if (. instance of array(*)) then 'array' else string(.))"/></xsl:template>`;

describe('xsl:if (XSLT §8.1)', () => {
  test.for<[string, string]>([
    ['true()', '<out>yes</out>'],
    ['false()', '<out/>'],
    ['w:wait(true())', '<out>yes</out>'],
    ['w:wait(())', '<out/>'],
    ["w:wait('')", '<out/>'],
    ["w:wait('0')", '<out>yes</out>'],
    ['w:wait(0)', '<out/>'],
    ['w:wait(0.5)', '<out>yes</out>'],
    ["w:wait(xs:double('NaN'))", '<out/>'],
    ['w:wait(doc/a)', '<out>yes</out>'],
    ['w:wait(doc/none)', '<out/>'],
  ])('gives its content when %s is true', async ([condition, expected], { run }) => {
    expect(await run(elementTemplate(`<xsl:if test="${condition}">yes</xsl:if>`), SOURCE)).toBe(expected);
  });

  test('gives content that is async', async ({ run }) => {
    expect(await run(elementTemplate(`<xsl:if test="true()"><xsl:sequence select="w:wait('yes')"/></xsl:if>`))).toBe(
      '<out>yes</out>'
    );
  });

  test('keeps the focus across an async test', async ({ run }) => {
    const content = `<xsl:for-each select="doc/a"><xsl:if test="w:wait(. = '2')"><xsl:value-of select="position()"/></xsl:if></xsl:for-each>`;
    expect(await run(elementTemplate(content), SOURCE)).toBe('<out>2</out>');
  });

  test.for(['w:wait((1, 2))', 'w:wait(map{})'])(
    'raises FORG0006 when %s has no effective boolean value',
    async (condition, { run }) => {
      expect(await run.codeOf(elementTemplate(`<xsl:if test="${condition}">yes</xsl:if>`))).toBe('FORG0006');
    }
  );
});

describe('xsl:choose (XSLT §8.2)', () => {
  /** An `xsl:choose` whose `xsl:when` elements test each of `tests` in turn, giving `1`, `2`..., then an `xsl:otherwise`. */
  const xslChoose = (tests: readonly string[], otherwise: string) => {
    const whens = tests.map((condition, index) => `<xsl:when test="${condition}">${index + 1}</xsl:when>`);
    return `<xsl:choose>${whens.join('')}${otherwise}</xsl:choose>`;
  };
  /** Declarations that put `xslChoose` in an `out` element, with an `xsl:otherwise` giving `other` by default. */
  const chooseTemplate = (tests: readonly string[], otherwise = '<xsl:otherwise>other</xsl:otherwise>') =>
    elementTemplate(xslChoose(tests, otherwise));

  test.for<[string[], string]>([
    [['w:wait(true())', 'w:wait(true())'], '<out>1</out>'],
    [['w:wait(false())', 'w:wait(true())'], '<out>2</out>'],
    [['false()', 'w:wait(doc/a)'], '<out>2</out>'],
    [['w:wait(false())', 'w:wait(())'], '<out>other</out>'],
  ])('gives the content of the first test of %j that is true', async ([tests, expected], { run }) => {
    expect(await run(chooseTemplate(tests), SOURCE)).toBe(expected);
  });

  test('gives nothing when no test is true and there is no xsl:otherwise', async ({ run }) => {
    expect(await run(chooseTemplate(['w:wait(false())'], ''))).toBe('<out/>');
  });

  test('evaluates no test after the first that is true', async ({ run }) => {
    expect(await run(chooseTemplate(['w:wait(true())', 'error()']))).toBe('<out>1</out>');
  });

  test('gives content that is async, in xsl:when and in xsl:otherwise', async ({ run }) => {
    const asyncChooseTemplate = (condition: string) =>
      elementTemplate(`<xsl:choose><xsl:when test="${condition}"><xsl:sequence select="w:wait('when')"/></xsl:when>
        <xsl:otherwise><xsl:sequence select="w:wait('otherwise')"/></xsl:otherwise></xsl:choose>`);
    expect(await run(asyncChooseTemplate('true()'))).toBe('<out>when</out>');
    expect(await run(asyncChooseTemplate('false()'))).toBe('<out>otherwise</out>');
  });

  test('keeps the focus across async tests', async ({ run }) => {
    const otherwise = '<xsl:otherwise><xsl:value-of select="w:wait(.)"/></xsl:otherwise>';
    const content = `<xsl:for-each select="doc/a">${xslChoose(["w:wait(. = '1')"], otherwise)}</xsl:for-each>`;
    expect(await run(elementTemplate(content), SOURCE)).toBe('<out>12</out>');
  });

  test('raises FORG0006 when a test has no effective boolean value', async ({ run }) => {
    expect(await run.codeOf(chooseTemplate(['w:wait(false())', 'w:wait((1, 2))']))).toBe('FORG0006');
  });
});

describe('xsl:where-populated (XSLT §8.4.1)', () => {
  test.for<[string, string, string]>([
    ['an element with no children', '<e/>', '0'],
    ['an element with only an attribute', '<e a="1"/>', '0'],
    ['an element with an empty child', '<e><f/></e>', '1 '],
    ['an element with only whitespace', '<e><xsl:text> </xsl:text></e>', '1  '],
    ['a document with no children', '<xsl:document/>', '0'],
    ['a document with a child', '<xsl:document><e/></xsl:document>', '1 '],
    ['a zero-length text node', `<xsl:value-of select="w:wait('')"/>`, '0'],
    ['a whitespace text node', '<xsl:text> </xsl:text>', '1  '],
    ['an attribute with a zero-length value', '<xsl:attribute name="a"/>', '0'],
    ['an attribute with a value', '<xsl:attribute name="a" select="w:wait(1)"/>', '1 1'],
    ['an empty comment', '<xsl:comment/>', '0'],
  ])('deems %s empty or not', async ([_, content, expected], { run }) => {
    expect(await run(sequenceTemplate(`<xsl:where-populated>${content}</xsl:where-populated>`))).toBe(expected);
  });

  test.for<[string, string]>([
    ["''", '0'],
    ["xs:anyURI('')", '0'],
    ["xs:hexBinary('')", '0'],
    ['0', '1 0'],
    ['false()', '1 false'],
    ['map{}', '0'],
    ['map{1: 2}', '1 map'],
    ['[]', '0'],
    ["['', [()], [['']]]", '0'],
    ["['', 'a']", '1 array'],
  ])('deems %s empty or not', async ([value, expected], { run }) => {
    const content = `<xsl:where-populated><xsl:sequence select="w:wait(${value})"/></xsl:where-populated>`;
    expect(await run(sequenceTemplate(content))).toBe(expected);
  });

  test('keeps the items that are populated, in order', async ({ run }) => {
    const content = `<xsl:where-populated><a/><b>1</b><xsl:sequence select="w:wait(('', 'c', ()))"/><d/><e>2</e></xsl:where-populated>`;
    expect(await run(elementTemplate(content))).toBe('<out><b>1</b>c<e>2</e></out>');
  });
});

describe('xsl:on-empty (XSLT §8.4.2)', () => {
  test.for<[string, string, string]>([
    ['nothing else', '', '<out>none</out>'],
    [
      'an instruction that gives nothing',
      '<xsl:for-each select="w:wait(doc/none)">x</xsl:for-each>',
      '<out>none</out>',
    ],
    ['an instruction that gives content', '<xsl:value-of select="w:wait(doc/a)"/>', '<out>1 2</out>'],
    [
      'vacuous items',
      `<xsl:sequence select="w:wait(('', []))"/><xsl:value-of select="''"/><xsl:document/>`,
      '<out>none</out>',
    ],
    ['an array of vacuous items', `<xsl:sequence select="w:wait([('', ['']), []])"/>`, '<out>none</out>'],
    ['whitespace', '<xsl:text> </xsl:text>', '<out> </out>'],
    ['an empty element', '<e/>', '<out><e/></out>'],
    ['an attribute', '<xsl:attribute name="a" select="w:wait(1)"/>', '<out a="1"/>'],
  ])(
    'is evaluated after %s only when that gives nothing but vacuous items',
    async ([_, content, expected], { run }) => {
      expect(await run(elementTemplate(`${content}<xsl:on-empty select="w:wait('none')"/>`), SOURCE)).toBe(expected);
    }
  );

  test('gives its own result alone, without the vacuous items before it', async ({ run }) => {
    expect(await run(sequenceTemplate(`<xsl:sequence select="'', ''"/><xsl:on-empty select="w:wait('none')"/>`))).toBe(
      '1 none'
    );
  });

  test('ignores what xsl:on-non-empty gives', async ({ run }) => {
    expect(await run(elementTemplate('<xsl:on-non-empty>x</xsl:on-non-empty><xsl:on-empty>none</xsl:on-empty>'))).toBe(
      '<out>none</out>'
    );
  });

  test.for<[string, string, string]>([
    ['is followed by an instruction', '<xsl:on-empty select="1"/><xsl:sequence select="2"/>', 'XTSE0010'],
    ['is followed by a literal result element', '<xsl:on-empty select="1"/><e/>', 'XTSE0010'],
    ['is followed by text', '<xsl:on-empty select="1"/>text', 'XTSE0010'],
    ['is one of two', '<xsl:on-empty select="1"/><xsl:on-empty select="2"/>', 'XTSE0010'],
    ['has both a select attribute and content', '<xsl:on-empty select="1">2</xsl:on-empty>', 'XTSE3185'],
  ])('raises an error when it %s', async ([_, content, code], { run }) => {
    expect(await run.codeOf(elementTemplate(content))).toBe(code);
  });
});

describe('xsl:on-non-empty (XSLT §8.4.3)', () => {
  /** Declarations that write `i` for each node a path selects, with a header and footer only when there are any. */
  const listTemplate = (path: string) =>
    elementTemplate(`<xsl:on-non-empty><head/></xsl:on-non-empty><xsl:for-each select="w:wait(${path})"><i/></xsl:for-each>
      <xsl:on-non-empty select="w:wait(doc/a[1])"/>`);

  test('is evaluated in its place when other instructions give items that are not vacuous', async ({ run }) => {
    expect(await run(listTemplate('doc/a'), SOURCE)).toBe('<out><head/><i/><i/><a>1</a></out>');
  });

  test('is not evaluated when they give nothing', async ({ run }) => {
    expect(await run(listTemplate('doc/none'), SOURCE)).toBe('<out/>');
  });

  test.for<[string, string]>([
    ['nothing else', ''],
    ['vacuous items', `<xsl:sequence select="w:wait(('', ['']))"/>`],
    ['only xsl:on-empty', '<xsl:on-empty select="()"/>'],
  ])('is not evaluated after %s', async ([_, content], { run }) => {
    expect(await run(sequenceTemplate(`<xsl:on-non-empty select="'x'"/>${content}`))).not.toContain('x');
  });

  test('gives the vacuous items of the others when it is not evaluated', async ({ run }) => {
    expect(
      await run(sequenceTemplate(`<xsl:sequence select="w:wait(('', ''))"/><xsl:on-non-empty select="'x'"/>`))
    ).toBe('2  ');
  });

  test('is evaluated instead of xsl:on-empty, and xsl:on-empty instead of it', async ({ run }) => {
    const onEmptyAndNonEmptyTemplate = (path: string) =>
      elementTemplate(`<xsl:on-non-empty>some </xsl:on-non-empty><xsl:value-of select="w:wait(${path})"/>
        <xsl:on-empty>none</xsl:on-empty>`);
    expect(await run(onEmptyAndNonEmptyTemplate('doc/a'), SOURCE)).toBe('<out>some 1 2</out>');
    expect(await run(onEmptyAndNonEmptyTemplate('doc/none'), SOURCE)).toBe('<out>none</out>');
  });

  test('raises XTSE3185 when it has both a select attribute and content', async ({ run }) => {
    expect(await run.codeOf(elementTemplate('<xsl:on-non-empty select="1">2</xsl:on-non-empty>'))).toBe('XTSE3185');
  });
});

describe('conditional content together (XSLT §8.4.5)', () => {
  /** The table of students from the specification's example, or a paragraph when there are none. */
  const STUDENTS = elementTemplate(`<div id="students">
    <xsl:where-populated><table>
      <xsl:on-non-empty><thead><tr><th>Name</th></tr></thead></xsl:on-non-empty>
      <xsl:where-populated><tbody>
        <xsl:for-each select="w:wait(doc/student)"><tr><td><xsl:value-of select="w:wait(name)"/></td></tr></xsl:for-each>
      </tbody></xsl:where-populated>
    </table></xsl:where-populated>
    <xsl:on-empty><p>There are no students</p></xsl:on-empty>
  </div>`);

  test('makes the table when there are students', async ({ run }) => {
    expect(await run(STUDENTS, '<doc><student><name>Ann</name></student></doc>')).toBe(
      '<out><div id="students"><table><thead><tr><th>Name</th></tr></thead><tbody><tr><td>Ann</td></tr></tbody></table></div></out>'
    );
  });

  test('makes the paragraph when there are none', async ({ run }) => {
    expect(await run(STUDENTS, '<doc/>')).toBe('<out><div id="students"><p>There are no students</p></div></out>');
  });
});
