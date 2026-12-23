import { test } from '@test/helpers/fixtures';
import { describe, expect } from 'vitest';

/** A template for the document that writes what the expression gives, as text, after the declarations given. */
const valueOfStylesheet = (select: string, declarations = '') =>
  `<xsl:output method="text"/>${declarations}<xsl:template match="/"><xsl:value-of select="${select}"/></xsl:template>`;

/** A row: what it shows, an expression, and what it gives. */
type Row = [name: string, select: string, expected: string];

describe('system-property() (XSLT §20.4.4)', () => {
  test.for<Row>([
    ['gives the version of XSLT', `system-property(w:wait('xsl:version'))`, '3.0'],
    ['takes an expanded name', `system-property('Q{http://www.w3.org/1999/XSL/Transform}xpath-version')`, '3.1'],
    ['gives the empty string for a property XSLT does not have', `system-property('xsl:nonsense')`, ''],
    ['gives the empty string for a name in another namespace', `system-property('f:version')`, ''],
    [
      'gives a value for each property available-system-properties names',
      `available-system-properties() = QName('http://www.w3.org/1999/XSL/Transform', 'version'),
        every $p in available-system-properties() satisfies system-property('Q{' || namespace-uri-from-QName($p) || '}' || local-name-from-QName($p)) != ''`,
      'true true',
    ],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select))).toBe(expected);
  });

  test.for([`'1x'`, `'u:x'`])('raises XTDE1390 for %s', async (name, { run }) => {
    expect(await run.codeOf(valueOfStylesheet(`system-property(${name})`))).toBe('XTDE1390');
  });
});

describe('element-available() (XSLT §24.2.2)', () => {
  test.for<Row>([
    ['is true for an instruction', `element-available(w:wait('xsl:if'))`, 'true'],
    ['is true for a declaration', `element-available('xsl:template')`, 'true'],
    ['is false for a name XSLT does not define', `element-available('xsl:nonsense')`, 'false'],
    [
      'is true for exsl:document',
      `element-available('Q{http://exslt.org/common}document'), element-available('f:document')`,
      'true false',
    ],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select))).toBe(expected);
  });

  test('reads a name with no prefix in the default namespace where it is called', async ({ run }) => {
    const declarations = `<xsl:output method="text"/><xsl:template match="/">
      <xsl:value-of select="element-available('if')" xmlns="http://www.w3.org/1999/XSL/Transform"/>,<xsl:value-of select="element-available('if')"/></xsl:template>`;
    expect(await run(declarations)).toBe('true,false');
  });

  test.for([`'1x'`, `'u:x'`])('raises XTDE1440 for %s', async (name, { run }) => {
    expect(await run.codeOf(valueOfStylesheet(`element-available(${name})`))).toBe('XTDE1440');
  });
});

describe('function-available() (XSLT §24.1.1)', () => {
  const FUNCTION = '<xsl:function name="f:f"><xsl:param name="p"/><xsl:sequence select="$p"/></xsl:function>';

  test.for<Row>([
    ['is true for a function of XPath, named with no prefix', `function-available(w:wait('abs'))`, 'true'],
    [
      'is true for a function of XSLT, named by its expanded name',
      `function-available('Q{http://www.w3.org/2005/xpath-functions}current-group')`,
      'true',
    ],
    ['is true for a function of the stylesheet', `function-available('f:f'), function-available('f:g')`, 'true false'],
    [
      'is true only for an arity the function has',
      `function-available('abs', 1), function-available('abs', 2), function-available('f:f', 1), function-available('f:f', 0)`,
      'true false true false',
    ],
    [
      'is true for the constructor of an atomic type, of one argument',
      `function-available('xs:integer'), function-available('xs:integer', 1), function-available('xs:integer', 2)`,
      'true true false',
    ],
    [
      'is true for the constructors of list types, but not of an abstract type',
      `function-available('xs:NMTOKENS'), function-available('xs:anyAtomicType'), function-available('xs:nonsense')`,
      'true false false',
    ],
    [
      'is true for the constructors of the union types, but not of NOTATION or a complex type',
      `('xs:numeric', 'xs:error', 'xs:NOTATION', 'xs:anyType', 'xs:untyped') ! function-available(., 1)`,
      'true true false false false',
    ],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select, FUNCTION))).toBe(expected);
  });

  test('is true, given no arity, for a function of any number of parameters', async ({ run }) => {
    const parameters = Array.from({ length: 21 }, (_, index) => `<xsl:param name="p${index}"/>`).join('');
    const declarations = `<xsl:function name="f:many">${parameters}<xsl:sequence select="1"/></xsl:function>`;
    expect(await run(valueOfStylesheet(`function-available('f:many')`, declarations))).toBe('true');
  });

  test('is false in a static expression for a function that reads a run', async ({ run }) => {
    const declarations = `<xsl:variable name="static" static="yes" select="function-available('current-group'), function-available('abs')"/>`;
    expect(await run(valueOfStylesheet('$static', declarations))).toBe('false true');
  });

  test.for([`'1x'`, `'u:x'`])('raises XTDE1400 for %s', async (name, { run }) => {
    expect(await run.codeOf(valueOfStylesheet(`function-available(${name})`))).toBe('XTDE1400');
  });
});

describe('type-available() (XSLT §24.1.4)', () => {
  test.for<Row>([
    ['is true for an atomic type', `type-available(w:wait('xs:integer'))`, 'true'],
    [
      'is true for a type that is not atomic',
      `type-available('xs:untyped'), type-available('xs:anyType')`,
      'true true',
    ],
    [
      'is true for the list types and the union types (XSLT §3.14)',
      `('xs:NMTOKENS', 'xs:IDREFS', 'xs:ENTITIES', 'xs:numeric', 'xs:error') ! type-available(.)`,
      'true true true true true',
    ],
    [
      'is true for the abstract atomic types',
      `type-available('xs:anyAtomicType'), type-available('xs:NOTATION')`,
      'true true',
    ],
    ['is false for a name XML Schema does not define', `type-available('xs:nonsense')`, 'false'],
    ['is false for a name in another namespace', `type-available('f:integer')`, 'false'],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select))).toBe(expected);
  });

  test('reads an unprefixed name in the default element/type namespace (XSLT §5.1.2)', async ({ run }) => {
    const template = `<xsl:template match="/" xpath-default-namespace="http://www.w3.org/2001/XMLSchema">
      <xsl:value-of select="type-available('integer')"/></xsl:template>`;
    expect(await run(template)).toBe('true');
  });

  test.for([`'1x'`, `'u:x'`])('raises XTDE1428 for %s', async (name, { run }) => {
    expect(await run.codeOf(valueOfStylesheet(`type-available(${name})`))).toBe('XTDE1428');
  });
});

describe('current-dateTime() and the functions read from it, in a run', () => {
  test('gives one time for the whole run, in a global variable and in a template', async ({ run }) => {
    const declarations = '<xsl:variable name="start" select="current-dateTime()"/>';
    const select = `w:wait($start) = current-dateTime(), current-date() = xs:date($start), current-time() = xs:time($start)`;
    expect(await run(valueOfStylesheet(select, declarations))).toBe('true true true');
  });

  test('gives the time the run started', async ({ run }) => {
    const before = Date.now();
    const time = Date.parse(await run(valueOfStylesheet('current-dateTime()')));
    expect(time).toBeGreaterThanOrEqual(before);
    expect(time).toBeLessThanOrEqual(Date.now());
  });
});
