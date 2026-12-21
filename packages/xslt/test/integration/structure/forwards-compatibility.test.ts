import { test } from '@test/helpers/fixtures';
import { createModuleResolver, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A template rule for the document whose body is in forwards-compatible mode, as XSLT 4.0. */
const xslt40Template = (body: string) => `<xsl:template match="/" version="4.0">[${body}]</xsl:template>`;

/** A template rule for the document whose body is in XSLT 3.0. */
const xslt30Template = (body: string) => `<xsl:template match="/">[${body}]</xsl:template>`;

describe('XSLT elements a later version may define (XSLT §3.10)', () => {
  test.for<[string, string, string]>([
    [
      'runs the fallbacks of one it does not know',
      '<xsl:future>x<xsl:fallback>f1</xsl:fallback><xsl:fallback>f2</xsl:fallback></xsl:future>',
      '[f1f2]',
    ],
    ['ignores attributes it does not know', '<xsl:value-of select="1" future="yes"/>', '[1]'],
    [
      'ignores the fallbacks of one it knows',
      '<xsl:sequence select="w:wait(1)"><xsl:fallback>f</xsl:fallback></xsl:sequence>',
      '[1]',
    ],
    [
      'runs the fallbacks of a declaration in a sequence constructor (§3.10)',
      '<xsl:key name="k" match="a" use="b"><xsl:fallback>f</xsl:fallback></xsl:key>',
      '[f]',
    ],
    [
      'runs the fallbacks of a declaration without checking it',
      '<xsl:template><xsl:fallback>f</xsl:fallback></xsl:template>',
      '[f]',
    ],
    [
      'runs the fallbacks of xsl:include in a sequence constructor',
      '<xsl:include href="missing.xsl"><xsl:fallback>f</xsl:fallback></xsl:include>',
      '[f]',
    ],
    [
      'runs the fallbacks of an element a sequence constructor cannot hold, whatever it is',
      '<xsl:if test="true()"><xsl:when><xsl:fallback>f</xsl:fallback></xsl:when></xsl:if>',
      '[f]',
    ],
    [
      'runs the fallbacks of a declaration in a literal result element',
      '<out><xsl:template><xsl:fallback>f</xsl:fallback></xsl:template></out>',
      '[<out>f</out>]',
    ],
    [
      'ignores an attribute in the XSLT namespace a literal result element does not have (§3.10)',
      '<out xsl:future="yes"/>',
      '[<out/>]',
    ],
  ])('in forwards-compatible mode, %s', async ([_, body, expected], { run }) => {
    expect(await run(xslt40Template(body))).toBe(expected);
  });

  // §3.10 reports one with no fallback as if forwards-compatible mode were off: a static error, reached or not.
  test.for<[string, string, string]>([
    [
      'XTSE0010 for one it does not know with no fallback, when it is reached',
      '<xsl:if test="w:wait(true())"><xsl:future/></xsl:if>',
      'XTSE0010',
    ],
    [
      'XTSE0010 for one it does not know with no fallback, when it is never reached',
      '<xsl:if test="w:wait(false())"><xsl:future/></xsl:if>',
      'XTSE0010',
    ],
    [
      'XTSE0620 for a variable with a select and a fallback',
      '<xsl:variable name="v" select="w:wait(2)"><xsl:fallback>f</xsl:fallback></xsl:variable><xsl:value-of select="$v"/>',
      'XTSE0620',
    ],
    [
      'XTSE0010 for a declaration in a sequence constructor with no fallback',
      '<xsl:key name="k" match="a" use="b"/>',
      'XTSE0010',
    ],
    [
      'XTSE0010 for a parameter of xsl:iterate after one it does not know',
      '<xsl:iterate select="1"><xsl:future><xsl:fallback/></xsl:future><xsl:param name="p" select="1"/></xsl:iterate>',
      'XTSE0010',
    ],
    [
      'XTSE0870 for xsl:value-of with a select and one it does not know',
      '<xsl:value-of select="1"><xsl:future><xsl:fallback/></xsl:future></xsl:value-of>',
      'XTSE0870',
    ],
    [
      'XTSE3185 for xsl:sequence with a select and one it does not know',
      '<xsl:sequence select="1"><xsl:future><xsl:fallback/></xsl:future></xsl:sequence>',
      'XTSE3185',
    ],
    // §3.10 ignores only the attributes XSLT 3.0 does not allow; those it allows are checked as ever.
    ['XTSE1660 for xsl:type on a literal result element (§27.2)', '<out xsl:type="xs:integer"/>', 'XTSE1660'],
    [
      'XTSE1660 for strict validation of a literal result element (§27.2)',
      '<out xsl:validation="strict"/>',
      'XTSE1660',
    ],
    ['XTSE0020 for an xsl:validation value it does not allow (§2.2)', '<out xsl:validation="bogus"/>', 'XTSE0020'],
    [
      'XTSE0808 for a literal result element that excludes a prefix not declared (§11.1.3)',
      '<out xsl:exclude-result-prefixes="nope"/>',
      'XTSE0808',
    ],
  ])('in forwards-compatible mode, raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(xslt40Template(body))).toBe(code);
  });

  test('in forwards-compatible mode, raises XTSE0010 for a template parameter after one it does not know', async ({
    run,
  }) => {
    const template = '<xsl:future><xsl:fallback/></xsl:future><xsl:param name="p"/>';
    expect(await run.codeOf(`<xsl:template match="/" version="4.0">${template}</xsl:template>`)).toBe('XTSE0010');
  });

  test.for<[string, string]>([
    ['<xsl:future version="4.0">x<xsl:fallback>f</xsl:fallback></xsl:future>', '[f]'],
    ['<out><xsl:future version="4.0">x<xsl:fallback>f</xsl:fallback></xsl:future></out>', '[<out>f</out>]'],
  ])('runs the fallbacks of one whose own version is later, inside XSLT 3.0: %s', async ([body, expected], { run }) => {
    expect(await run(xslt30Template(body))).toBe(expected);
  });

  test('in forwards-compatible mode, ignores a declaration it does not know', async ({ run }) => {
    expect(await run(`<xsl:future-declaration version="4.0"/>${xslt30Template('ok')}`)).toBe('[ok]');
  });

  test('in forwards-compatible mode, ignores an instruction at the top level with its content (§3.10)', async ({
    run,
  }) => {
    expect(await run(`<xsl:value-of version="4.0" select="1"><xsl:if/></xsl:value-of>${xslt30Template('ok')}`)).toBe(
      '[ok]'
    );
  });

  test.for<[string, string, string]>([
    ['XTSE0010 for an instruction it does not know', xslt30Template('<xsl:future/>'), 'XTSE0010'],
    ['XTSE0010 for a declaration it does not know', `<xsl:future-declaration/>${xslt30Template('')}`, 'XTSE0010'],
    [
      'XTSE0010 for a declaration it does not know, whose type attribute is no schema type of XSLT 3.0',
      `<xsl:future-declaration type="t"/>${xslt30Template('')}`,
      'XTSE0010',
    ],
    [
      'XTSE0010 for a declaration in a sequence constructor, before the error of the element holding it',
      `<xsl:key name="n" match="p" use="."><xsl:template match="/"/></xsl:key>${xslt30Template('')}`,
      'XTSE0010',
    ],
    [
      'XTSE0010 for an element a sequence constructor cannot hold, inside a fallback that is not used',
      xslt30Template('<xsl:sequence select="1"><xsl:fallback><xsl:when test="1"/></xsl:fallback></xsl:sequence>'),
      'XTSE0010',
    ],
    [
      'XTSE0170 for xsl:include where only other elements may stand',
      xslt30Template('<xsl:choose><xsl:include href="a.xsl"/><xsl:otherwise/></xsl:choose>'),
      'XTSE0170',
    ],
    [
      'XTSE0090 for an attribute it does not know',
      xslt30Template('<xsl:value-of select="1" future="yes"/>'),
      'XTSE0090',
    ],
    [
      'XTSE0805 for an attribute in the XSLT namespace a literal result element does not have',
      xslt30Template('<out xsl:future="yes"/>'),
      'XTSE0805',
    ],
    [
      'XTSE3185 for xsl:sequence with a select and content other than fallbacks',
      xslt30Template('<xsl:sequence select="1">x</xsl:sequence>'),
      'XTSE3185',
    ],
    [
      'XTSE0620 for a variable with a select and content',
      xslt30Template('<xsl:variable name="v" select="1">x</xsl:variable>'),
      'XTSE0620',
    ],
  ])('in XSLT 3.0, raises %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations)).toBe(code);
  });

  test.for(['nonsense', 'toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__'])(
    'raises XTSE0010 for xsl:%s, even when named like a member of Object.prototype',
    async (name, { run }) => {
      expect(await run.codeOf(xslt30Template(`<xsl:${name}/>`))).toBe('XTSE0010');
    }
  );

  test('are unknown to element-available, as unknown functions are to function-available', async ({ run }) => {
    const body = `<xsl:value-of select="element-available('xsl:iterate'), element-available('xsl:future'),
      function-available('accumulator-before'), function-available('f:future')"/>`;
    expect(await run(xslt30Template(body))).toBe('[true false true false]');
  });
});

/** An XSLT element with the name and attributes given, holding only an `xsl:fallback`. */
const withFallback = (name: string, attributes: string) => `<xsl:${name} ${attributes}><xsl:fallback/></xsl:${name}>`;

describe('xsl:fallback beside a select attribute', () => {
  test.for<[string, string, string]>([
    ['xsl:sequence (§11.10)', withFallback('sequence', 'select="1"'), '[1]'],
    [
      'xsl:namespace (§11.7)',
      `<xsl:variable name="e"><e><xsl:namespace name="p" select="'urn:p'"><xsl:fallback/></xsl:namespace></e></xsl:variable>
        <xsl:value-of select="namespace-uri-for-prefix('p', $e/e)"/>`,
      '[urn:p]',
    ],
    [
      'xsl:perform-sort (§13.2)',
      '<xsl:perform-sort select="2, 1"><xsl:sort/><xsl:fallback/></xsl:perform-sort>',
      '[1 2]',
    ],
    ['xsl:try (§8.3)', '<xsl:try select="1"><xsl:catch/><xsl:fallback/></xsl:try>', '[1]'],
    [
      'xsl:map-entry (§21.3)',
      `<xsl:variable name="m" as="map(*)"><xsl:map><xsl:map-entry key="'k'" select="1"><xsl:fallback/></xsl:map-entry></xsl:map></xsl:variable>
        <xsl:value-of select="$m?k"/>`,
      '[1]',
    ],
  ])('is allowed in %s', async ([_, body, expected], { run }) => {
    expect(await run(xslt30Template(body))).toBe(expected);
  });

  /** Instructions that must be empty beside their select attribute, each holding a fallback: what each is, and its error. */
  const MUST_BE_EMPTY: [string, string, string][] = [
    ['XTSE0620 for xsl:variable', withFallback('variable', 'name="v" select="1"'), 'XTSE0620'],
    [
      'XTSE0620 for xsl:with-param',
      `<xsl:apply-templates select="()">${withFallback('with-param', 'name="p" select="1"')}</xsl:apply-templates>`,
      'XTSE0620',
    ],
    ['XTSE0840 for xsl:attribute', `<e>${withFallback('attribute', 'name="a" select="1"')}</e>`, 'XTSE0840'],
    ['XTSE0870 for xsl:value-of', withFallback('value-of', 'select="1"'), 'XTSE0870'],
    [
      'XTSE0880 for xsl:processing-instruction',
      withFallback('processing-instruction', 'name="p" select="1"'),
      'XTSE0880',
    ],
    ['XTSE0940 for xsl:comment', withFallback('comment', 'select="1"'), 'XTSE0940'],
    [
      'XTSE1015 for xsl:sort',
      `<xsl:perform-sort select="1">${withFallback('sort', 'select="."')}</xsl:perform-sort>`,
      'XTSE1015',
    ],
    ['XTSE3150 for xsl:catch', `<xsl:try>${withFallback('catch', 'select="1"')}</xsl:try>`, 'XTSE3150'],
    [
      'XTSE3200 for xsl:merge-key',
      `<xsl:merge><xsl:merge-source select="1">${withFallback('merge-key', 'select="."')}</xsl:merge-source>
        <xsl:merge-action/></xsl:merge>`,
      'XTSE3200',
    ],
    [
      'XTSE3125 for xsl:break',
      `<xsl:iterate select="1">${withFallback('break', 'select="1"')}</xsl:iterate>`,
      'XTSE3125',
    ],
    [
      'XTSE3125 for xsl:on-completion',
      `<xsl:iterate select="1">${withFallback('on-completion', 'select="1"')}</xsl:iterate>`,
      'XTSE3125',
    ],
  ];

  test.for(MUST_BE_EMPTY)('raises %s, which must otherwise be empty', async ([_, body, code], { run }) => {
    expect(await run.codeOf(xslt30Template(body))).toBe(code);
  });

  test('raises XTSE0620 for xsl:param, which must otherwise be empty', async ({ run }) => {
    expect(await run.codeOf(`${withFallback('param', 'name="p" select="1"')}${xslt30Template('')}`)).toBe('XTSE0620');
  });

  test.for(MUST_BE_EMPTY)('raises %s, inside a fallback that is not used', async ([_, body, code], { run }) => {
    expect(
      await run.codeOf(xslt30Template(`<xsl:sequence select="1"><xsl:fallback>${body}</xsl:fallback></xsl:sequence>`))
    ).toBe(code);
  });
});

describe('static errors inside a fallback that is not used (XSLT §24.2.3)', () => {
  /** A fallback of an instruction this processor has, which is never run, holding `content`. */
  const unusedFallback = (content: string) =>
    `<xsl:sequence select="1"><xsl:fallback>${content}</xsl:fallback></xsl:sequence>`;

  test.for<[string, string, string]>([
    [
      'XPST0003 for an expression that does not parse',
      xslt30Template(unusedFallback('<xsl:value-of select="1 +"/>')),
      'XPST0003',
    ],
    [
      'XPST0008 for a variable not in scope',
      xslt30Template(unusedFallback('<xsl:value-of select="$none"/>')),
      'XPST0008',
    ],
    [
      'XTSE0650 for a template not declared',
      xslt30Template(unusedFallback('<xsl:call-template name="none"/>')),
      'XTSE0650',
    ],
    [
      'XTSE0020 for a value an attribute cannot have',
      xslt30Template(unusedFallback('<xsl:perform-sort select="1"><xsl:sort order="sideways"/></xsl:perform-sort>')),
      'XTSE0020',
    ],
    [
      'XTSE0020 for a value template whose written value an attribute cannot have',
      xslt30Template(unusedFallback('<xsl:result-document indent="{{yes}}"/>')),
      'XTSE0020',
    ],
    [
      'XPST0003 in a fallback of a sequence constructor',
      xslt30Template('<xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback>'),
      'XPST0003',
    ],
    [
      'XPST0003 in a fallback of an instruction that holds no sequence constructor',
      xslt30Template('<xsl:copy-of select="1"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:copy-of>'),
      'XPST0003',
    ],
    [
      'XPST0003 in a fallback of xsl:on-empty beside its select',
      xslt30Template(
        '<e><xsl:on-empty select="1"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:on-empty></e>'
      ),
      'XPST0003',
    ],
    [
      'XPST0003 in a fallback of a part of a declaration',
      `<xsl:template match="/"><xsl:context-item use="required"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:context-item><xsl:param name="p" select="1"/></xsl:template>`,
      'XPST0003',
    ],
    [
      'XPST0003 in a fallback of a declaration',
      `<xsl:output><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:output>${xslt30Template('')}`,
      'XPST0003',
    ],
  ])('raises %s', async ([_, declarations, code], { run }) => {
    expect(await run.codeOf(declarations)).toBe(code);
  });

  test('raises XPST0003 in a fallback of xsl:include', async ({ run }) => {
    const include = '<xsl:include href="m.xsl"><xsl:fallback><xsl:value-of select="1 +"/></xsl:fallback></xsl:include>';
    const uriResolver = createModuleResolver(stylesheet(''), 'http://example.com/m.xsl');
    expect(await run.codeOf(`${include}${xslt30Template('')}`, undefined, {}, { resources: { uriResolver } })).toBe(
      'XPST0003'
    );
  });

  test('accepts a fallback without errors in the content of an instruction', async ({ run }) => {
    const body = '<xsl:if test="true()">x<xsl:fallback>f</xsl:fallback></xsl:if>';
    expect(await run(xslt30Template(`${body}${body}`))).toBe('[xx]');
  });

  test('raises no dynamic error, which only running it could raise (§2.14)', async ({ run }) => {
    const body = unusedFallback('<xsl:element name="{{x}}"/>');
    expect(await run(xslt30Template(body))).toBe('[1]');
  });

  test('reads the variables in scope, without evaluating one only it reads', async ({ run }) => {
    const variables =
      '<xsl:variable name="v" select="error()"/><xsl:variable name="w" select="2"/><xsl:value-of select="$w"/>';
    const body = `${variables}${unusedFallback('<xsl:value-of select="$v, $w"/>')}`;
    expect(await run(xslt30Template(body))).toBe('[21]');
  });
});

describe('extension instructions (XSLT §24.2)', () => {
  /** An extension instruction this processor does not have, with the content given. */
  const extension = (content: string) =>
    `<e:thing xmlns:e="urn:e" xsl:extension-element-prefixes="e">${content}</e:thing>`;

  test('run their fallbacks when the processor does not have them', async ({ run }) => {
    const declarations = xslt30Template(extension('<xsl:fallback>f</xsl:fallback>'));
    expect(await run(declarations)).toBe('[f]');
  });

  test('hold what the extension defines, not a sequence constructor', async ({ run }) => {
    const content = extension('<xsl:param name="p"/><xsl:fallback>f</xsl:fallback>');
    expect(await run(xslt30Template(content))).toBe('[f]');
  });

  test('raise XTDE1450 only when one without a fallback is reached', async ({ run }) => {
    const branch = (condition: string) =>
      xslt30Template(`<xsl:if test="w:wait(${condition})">${extension('')}</xsl:if>`);
    expect(await run(branch('false()'))).toBe('[]');
    expect(await run.codeOf(branch('true()'))).toBe('XTDE1450');
  });

  test.for([
    '<out xsl:extension-element-prefixes="xs"/>',
    '<out xsl:extension-element-prefixes="xs"><xs:thing><xsl:fallback/></xs:thing></out>',
    '<out xsl:extension-element-prefixes="xsl"/>',
    '<out xsl:extension-element-prefixes="err"/>',
  ])(
    'raise XTSE0085 for a reserved namespace named as an extension namespace, used or not (§24): %s',
    async (body, { run }) => {
      expect(await run.codeOf(xslt30Template(body))).toBe('XTSE0085');
    }
  );
});
