import { codeOf, transformModules } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';

interface DeclarationCase {
  readonly name: string;
  /** What declares it one way, and another. */
  readonly first: string;
  readonly second: string;
  /** What shows which way it is declared, in the rule for the document. */
  readonly body: string;
  /** What that gives for each of the two. */
  readonly results: readonly [string, string];
  /** The error of declaring it both ways at one precedence. */
  readonly code: string;
}

/** A declaration case whose two declarations differ in one word, which is what its body gives. */
function declarationCase(
  name: string,
  code: string,
  declaration: (word: string) => string,
  body: string
): DeclarationCase {
  return { name, code, first: declaration('one'), second: declaration('two'), body, results: ['one', 'two'] };
}

const DECLARATION_CASES: readonly DeclarationCase[] = [
  declarationCase(
    'xsl:variable',
    'XTSE0630',
    (word) => `<xsl:variable name="v" select="'${word}'"/>`,
    '<xsl:value-of select="$v"/>'
  ),
  declarationCase(
    'xsl:param',
    'XTSE0630',
    (word) => `<xsl:param name="v" select="'${word}'"/>`,
    '<xsl:value-of select="$v"/>'
  ),
  declarationCase(
    'xsl:function',
    'XTSE0770',
    (word) => `<xsl:function name="f:f"><xsl:sequence select="'${word}'"/></xsl:function>`,
    '<xsl:value-of select="f:f()"/>'
  ),
  declarationCase(
    'xsl:template',
    'XTSE0660',
    (word) => `<xsl:template name="t">${word}</xsl:template>`,
    '<xsl:call-template name="t"/>'
  ),
  declarationCase(
    'xsl:character-map',
    'XTSE1580',
    (word) =>
      `<xsl:output use-character-maps="c"/><xsl:character-map name="c"><xsl:output-character character="!" string="${word}"/></xsl:character-map>`,
    '<xsl:text>!</xsl:text>'
  ),
  declarationCase(
    'xsl:accumulator',
    'XTSE3350',
    (word) =>
      `<xsl:accumulator name="a" initial-value="'${word}'"><xsl:accumulator-rule match="none" select="1"/></xsl:accumulator><xsl:mode use-accumulators="a"/>`,
    `<xsl:value-of select="accumulator-before('a')"/>`
  ),
  declarationCase(
    'xsl:decimal-format',
    'XTSE1290',
    (word) => `<xsl:decimal-format name="d" NaN="${word}"/>`,
    `<xsl:value-of select="format-number(number('none'), '0', 'd')"/>`
  ),
  {
    name: 'xsl:namespace-alias',
    code: 'XTSE0810',
    first: '<xsl:namespace-alias stylesheet-prefix="f" result-prefix="xsl"/>',
    second: '<xsl:namespace-alias stylesheet-prefix="f" result-prefix="xs"/>',
    body: '<xsl:variable name="e"><f:e/></xsl:variable><xsl:value-of select="namespace-uri($e/*)"/>',
    results: ['http://www.w3.org/1999/XSL/Transform', 'http://www.w3.org/2001/XMLSchema'],
  },
  {
    name: 'xsl:mode',
    code: 'XTSE0545',
    first: '<xsl:mode name="m" on-no-match="shallow-copy"/>',
    second: '<xsl:mode name="m" on-no-match="deep-skip"/>',
    body: '<xsl:apply-templates select="/doc/a" mode="m"/>',
    results: ['<a> </a>', ''],
  },
  {
    name: 'xsl:output',
    code: 'XTSE1560',
    first: '<xsl:output method="text" item-separator="!" build-tree="no"/>',
    second: '<xsl:output method="text" item-separator="?" build-tree="no"/>',
    body: '<xsl:sequence select="1, 2"/>',
    results: ['1!2', '1?2'],
  },
  {
    name: 'xsl:strip-space',
    code: 'XTSE0270',
    first: '<xsl:strip-space elements="a"/>',
    second: '<xsl:preserve-space elements="a"/>',
    body: `<xsl:value-of select="count(/doc/a/text())"/>`,
    results: ['0', '1'],
  },
];

const SOURCE = '<doc><a> </a></doc>';

/** A top module with the rule for the document, which imports the modules given, and what it declares itself. */
function topModule(body: string, imports: readonly string[], declarations = ''): string {
  const importDeclarations = imports.map((href) => `<xsl:import href="${href}"/>`).join('');
  return `${importDeclarations}${declarations}<xsl:template match="/">${body}</xsl:template>`;
}

describe('of two conflicting declarations (XSLT §3.11)', () => {
  describe.each(DECLARATION_CASES)('$name', ({ name, first, second, body, results, code }) => {
    const [ofFirst, ofSecond] = results;

    it('that of the importing module is the one used', () => {
      expect(transformModules('top', { top: topModule(body, ['m'], second), m: first }, SOURCE)).toBe(ofSecond);
      expect(transformModules('top', { top: topModule(body, ['m'], first), m: second }, SOURCE)).toBe(ofFirst);
    });

    it('that of the module imported last is the one used', () => {
      const modules = { first, second };
      expect(transformModules('top', { top: topModule(body, ['first', 'second']), ...modules }, SOURCE)).toBe(ofSecond);
      expect(transformModules('top', { top: topModule(body, ['second', 'first']), ...modules }, SOURCE)).toBe(ofFirst);
    });

    it('that of the module imported last is used before one of a module the first imports', () => {
      const modules = { top: topModule(body, ['m', 'n']), m: '<xsl:import href="o"/>', n: second, o: first };
      expect(transformModules('top', modules, SOURCE)).toBe(ofSecond);
    });

    it(`both are the error ${code} in a module and another it includes`, () => {
      const modules = { top: topModule(body, [], `${first}<xsl:include href="m"/>`), m: second };
      expect(codeOf(() => transformModules('top', modules, SOURCE))).toBe(code);
    });

    it("both are an error in one module, XTSE0580 for two parameters (exemplar's choice)", () => {
      const modules = { top: topModule(body, [], first + second) };
      // Two xsl:param elements beside each other have an error of their own.
      const ownCode = name === 'xsl:param' ? 'XTSE0580' : code;
      expect(codeOf(() => transformModules('top', modules, SOURCE))).toBe(ownCode);
    });
  });

  it.each(DECLARATION_CASES.filter(({ name }) => name !== 'xsl:strip-space'))(
    '$name may be declared twice below one of a higher precedence',
    ({ first, second, body, results }) => {
      const modules = { top: topModule(body, ['m'], second), m: `${first}<xsl:include href="n"/>`, n: second };
      expect(transformModules('top', modules, SOURCE)).toBe(results[1]);
    }
  );

  it('xsl:strip-space may not be', () => {
    const modules = {
      top: topModule('', ['m'], '<xsl:strip-space elements="a"/>'),
      m: '<xsl:strip-space elements="a"/><xsl:preserve-space elements="a"/>',
    };
    expect(codeOf(() => transformModules('top', modules, SOURCE))).toBe('XTSE0270');
  });
});

describe('declarations that add to each other', () => {
  it('are those of a key, whatever their precedence', () => {
    const body = `<xsl:value-of select="key('k', ('one', 'two')) ! name()"/>`;
    const modules = {
      top: topModule(body, ['m'], `<xsl:key name="k" match="a" use="'one'"/>`),
      m: `<xsl:key name="k" match="doc" use="'two'"/>`,
    };
    expect(transformModules('top', modules, SOURCE)).toBe('doc a');
  });

  it('are those of an attribute set, the higher precedence deciding an attribute both give', () => {
    const set = (attributes: string): string => `<xsl:attribute-set name="s">${attributes}</xsl:attribute-set>`;
    const attribute = (name: string, value: string): string => `<xsl:attribute name="${name}">${value}</xsl:attribute>`;
    const modules = {
      top: topModule('<out xsl:use-attribute-sets="s"/>', ['m'], set(attribute('b', 'top') + attribute('c', 'top'))),
      m: set(attribute('a', 'm') + attribute('b', 'm')),
    };
    expect(transformModules('top', modules, SOURCE)).toBe('<out a="m" b="top" c="top"/>');
  });

  it.each([
    [
      'xsl:output',
      '<xsl:output method="text" item-separator="!"/>',
      '<xsl:output item-separator="?" build-tree="no"/>',
      '<xsl:sequence select="1, 2"/>',
      '1?2',
    ],
    [
      'xsl:mode',
      '<xsl:mode on-no-match="deep-skip" on-multiple-match="fail"/>',
      '<xsl:mode on-multiple-match="use-last"/><xsl:template match="a">1</xsl:template><xsl:template match="a">2</xsl:template>',
      '<xsl:apply-templates select="/doc/a, /doc/a/text()"/>',
      '2',
    ],
    [
      'xsl:decimal-format',
      '<xsl:decimal-format NaN="none" infinity="m"/>',
      '<xsl:decimal-format infinity="top"/>',
      `<xsl:value-of select="format-number(number('x'), '0'), format-number(1 div 0e0, '0')"/>`,
      'none top',
    ],
  ])('are those of %s, for the attributes only one gives', (_, lower, higher, body, result) => {
    expect(transformModules('top', { top: topModule(body, ['m'], higher), m: lower }, SOURCE)).toBe(result);
  });
});

describe('xsl:strip-space and xsl:preserve-space (XSLT §4.4.2)', () => {
  const isPreserved = (higher: string, lower: string): boolean => {
    const body = '<xsl:value-of select="exists(/doc/a/text())"/>';
    return transformModules('top', { top: topModule(body, ['m'], higher), m: lower }, SOURCE) === 'true';
  };
  const stripSpace = (elements: string): string => `<xsl:strip-space elements="${elements}"/>`;
  const preserveSpace = (elements: string): string => `<xsl:preserve-space elements="${elements}"/>`;

  it('are decided by precedence before the priority of their name tests', () => {
    expect(isPreserved(preserveSpace('*'), stripSpace('a'))).toBe(true);
    expect(isPreserved(stripSpace('*'), preserveSpace('a'))).toBe(false);
  });
});
