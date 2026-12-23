import { describe, expect, it } from 'vitest';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { itemsToJS, type TransformOptions, XsltCompiler } from '@/index';
import {
  codeOf,
  createCollectingListener,
  elementA,
  errorOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
  fnTransformExecutable,
  transformModules,
  transformWithPromises,
  xslPackage,
} from '../helpers/transform.ts';

/** What a rule for the document writes for the parameter `v`, of the type given, when a run is given a value for it. */
const writeParameter = (type: string, value: unknown): string =>
  transform(
    `<xsl:output method="text"/><xsl:param name="v" as="${type}"/>${rootTemplate('<xsl:value-of select="$v"/>')}`,
    '<doc/>',
    { parameters: { v: value } }
  );

describe('JavaScript values given for parameters (XSLT §2.3.2)', () => {
  it.each([
    ['xs:integer', 10, '10'],
    ['xs:decimal', 9.95, '9.95'],
    ['xs:date', '2024-05-01', '2024-05-01'],
    ['xs:date', new Date(0), '1970-01-01Z'],
    ['xs:integer*', [1, 2], '1 2'],
    ['xs:integer?', null, ''],
    ['xs:integer?', undefined, ''],
  ])('are converted to the declared type of a stylesheet parameter: %s from %j', (type, value, written) => {
    expect(writeParameter(type, value)).toBe(written);
  });

  it.each([
    ['xs:integer', 10.5, 'The parameter $v: 10.5 is not an integer'],
    ['xs:date', 'tomorrow', 'The parameter $v: "tomorrow" is not a valid xs:date'],
    ['xs:string', 5, 'The parameter $v must be xs:string, but was given a value of type xs:integer'],
    ['xs:integer', 'two', 'The parameter $v: "two" is not a valid xs:integer'],
    ['xs:decimal', Number.NaN, 'The parameter $v: NaN is not a finite number'],
    ['xs:QName', 'a:b', 'The parameter $v: No namespace is bound to the prefix a'],
  ])('raise XTTE0590 at the declaration of a stylesheet parameter of %s given %o', (type, value, description) => {
    const error = errorOf(() => writeParameter(type, value));
    expect(error).toMatchObject({ code: 'XTTE0590', description, location: { line: 4 } });
  });

  /** Rules for `a` and `b` that write a parameter `p` and a tunnel parameter `t`, whose types differ between them. */
  const typedTemplates = new XsltCompiler().compile(
    stylesheet(`<xsl:output method="text"/>
      <xsl:template match="a" name="a"><xsl:param name="p" as="xs:date"/><xsl:param name="t" as="xs:decimal" tunnel="yes"/>
        <xsl:value-of select="$p instance of xs:date, $t"/>
        <xsl:apply-templates select="b"><xsl:with-param name="p" select="7"/><xsl:with-param name="u" select="1" tunnel="yes"/></xsl:apply-templates>
      </xsl:template>
      <xsl:template match="b"><xsl:param name="p" as="xs:integer"/><xsl:param name="t" as="xs:float" tunnel="yes"/>
        <xsl:value-of select="'', $p, $t instance of xs:float"/></xsl:template>`)
  );
  const options = { templateParameters: { p: '2024-05-01' }, tunnelParameters: { t: 1.5 } };

  it('are converted to the type each template declares for a parameter or a tunnel parameter', () => {
    const a = elementA(parse('<d><a><b/></a></d>'));
    expect(typedTemplates.transform(undefined, { ...options, initialMatchSelection: [a] })).toBe('true 1.5 7 true');
    expect(typedTemplates.transform(a, { ...options, initialTemplate: 'a' })).toBe('true 1.5 7 true');
  });

  it('raise XTTE0590 for a value the type of a template parameter cannot take', () => {
    expect(codeOf(() => typedTemplates.callTemplate('a', { ...options, templateParameters: { p: 'tomorrow' } }))).toBe(
      'XTTE0590'
    );
  });

  it('are not converted again where a template passes on a parameter of no type', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:template name="outer"><xsl:param name="p"/><xsl:call-template name="inner"><xsl:with-param name="p" select="$p"/></xsl:call-template></xsl:template>
        <xsl:template name="inner"><xsl:param name="p" as="xs:integer"/></xsl:template>`)
    );
    expect(codeOf(() => executable.callTemplate('outer', { templateParameters: { p: '1' } }))).toBe('XTTE0590');
  });

  it("raise InvalidArgumentError for a value with no XDM equivalent, and report a template parameter's XTTE0590 to the listener", () => {
    expect(() => writeParameter('xs:integer', Symbol('v'))).toThrow(InvalidArgumentError);
    const declarations = `<xsl:template match="/"><xsl:param name="p" as="xs:decimal"/></xsl:template>`;
    const { listener, warnings } = createCollectingListener();
    const errors: unknown[] = [];
    const options = {
      templateParameters: { p: Number.NaN },
      listener: { ...listener, error: (error: unknown) => errors.push(error) },
    };
    const raised = errorOf(() => transform(declarations, '<doc/>', options as TransformOptions));
    expect(raised).toMatchObject({ name: 'XsltException', code: 'XTTE0590' });
    expect([errors, warnings]).toEqual([[raised], []]);
  });

  it('are those the run was given, whatever the caller changes while the async run is pending', async () => {
    const [list, inner, date, bytes] = [[1, 2], new Map([['a', [1]]]), new Date(0), new Uint8Array([1, 2])];
    const settings = { size: 1, inner, date, bytes };
    const declarations = `<xsl:output method="text"/><xsl:param name="list"/><xsl:param name="settings"/>
      <xsl:template match="/"><xsl:value-of select="w:wait('-'), $list, $settings?size, $settings?inner?a, $settings?date, $settings?bytes"/></xsl:template>`;
    const result = transformWithPromises(declarations, '<doc/>', { parameters: { list, settings } });
    list.push(3);
    settings.size = 2;
    inner.get('a')?.push(2);
    date.setFullYear(1999);
    bytes.fill(9);
    expect(await result).toBe('- 1 2 1 1 1970-01-01T00:00:00Z AQI=');
  });

  it('are converted for a rule that a built-in rule passes them on to', () => {
    const declarations = `<xsl:template match="doc"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p + 1"/></xsl:template>`;
    expect(transform(declarations, '<doc/>', { templateParameters: { p: 1 } })).toBe('2');
  });

  it('are converted to the types of the parameters of the initial function', () => {
    const executable = new XsltCompiler().compile(
      stylesheet(`<xsl:function name="f:next" visibility="public"><xsl:param name="n" as="xs:integer"/><xsl:param name="d" as="xs:date"/>
        <xsl:sequence select="string($n + 1), string($d + xs:dayTimeDuration('P1D'))"/></xsl:function>`)
    );
    expect(itemsToJS(executable.callFunction('Q{urn:f}next', [4, '2024-05-01']))).toEqual(['5', '2024-05-02']);
  });
});

describe('names in `parameters` that no stylesheet parameter has', () => {
  /** What the listener of a run with the stylesheet parameters given is warned of. */
  const warningsOf = (declarations: string, parameters: NonNullable<TransformOptions['parameters']>) => {
    const { listener, warnings } = createCollectingListener();
    transform(declarations, '<doc/>', { parameters, listener });
    return warnings.map(({ code, description }) => [code, description]);
  };
  const declarations = `<xsl:param name="p"/><xsl:param name="s" static="yes" select="1"/><xsl:variable name="v"/>`;

  it('are reported in one warning, which names static parameters as ones for the compiler', () => {
    expect(warningsOf(declarations, { p: 1 })).toEqual([]);
    expect(warningsOf(declarations, { p: 1, limt: 2, v: 3 })).toEqual([
      ['PARAMETERS_NOT_DECLARED', 'Parameters ignored: the stylesheet declares no parameter limt, v'],
    ]);
    expect(warningsOf(declarations, { s: 2, limt: 2 })).toEqual([
      [
        'PARAMETERS_NOT_DECLARED',
        "Parameters ignored: the stylesheet declares no parameter limt; static, to be given in the compiler's staticParameters: s",
      ],
    ]);
  });

  it('are warned of though a required parameter has no value', () => {
    const { listener, warnings } = createCollectingListener();
    const run = () =>
      transform('<xsl:param name="draft" required="yes"/>', '<doc/>', { parameters: { drfat: 1 }, listener });
    expect(codeOf(run)).toBe('XTDE0050');
    expect(warnings).toHaveLength(1);
  });

  it('are checked against every parameter of that name, including those of used packages', () => {
    const warningsWith = (libraryParameter: string, declarations: string): (string | undefined)[] => {
      const { listener, warnings } = createCollectingListener();
      const packages = [new XsltCompiler().compilePackage(xslPackage(libraryParameter))];
      const using = `<xsl:use-package name="urn:lib"/>${declarations}`;
      transform(using, '<doc/>', { parameters: { x: 5 }, listener }, { packages });
      return warnings.map((warning) => warning.description);
    };
    const staticX = '<xsl:param name="x" static="yes" select="1"/>';
    expect(warningsWith('<xsl:param name="x"/>', staticX)).toEqual([]);
    expect(warningsWith(staticX, '')).toEqual(['Parameters ignored: the stylesheet declares no parameter x']);
  });

  it("are not warned of for a run fn:transform starts, which passes over them (exemplar's choice)", () => {
    const { listener, warnings } = createCollectingListener();
    const options = `, 'stylesheet-params': map { QName('', 'limt'): 1 }, 'static-params': map { QName('', 'drfat'): 1 }`;
    const inner = stylesheet('<xsl:template name="xsl:initial-template"><x/></xsl:template>');
    fnTransformExecutable(options).transform(undefined, { parameters: { inner }, listener });
    expect(warnings).toEqual([]);
  });

  it('are not warned of for a package fn:transform recompiles with static parameters', () => {
    const { listener, warnings } = createCollectingListener();
    const library = xslPackage('<xsl:template name="go" visibility="public"><x/></xsl:template>');
    const packages = [new XsltCompiler({ listener }).compilePackage(library)];
    const call = `transform(map { 'package-name': 'urn:lib', 'initial-template': QName('', 'go'), 'static-params': map { QName('', 'drfat'): 1 } })?output`;
    expect(transform(rootTemplate(`<xsl:copy-of select="${call}"/>`), '<doc/>', { listener }, { packages })).toBe(
      '<x/>'
    );
    expect(warnings).toEqual([]);
  });

  it('are warned of for a parameter a variable of higher import precedence overrides', () => {
    const { listener, warnings } = createCollectingListener();
    const modules = {
      'main.xsl': '<xsl:import href="imported.xsl"/><xsl:variable name="p" select="1"/>',
      'imported.xsl': '<xsl:param name="p"/>',
    };
    transformModules('main.xsl', modules, '<doc/>', { parameters: { p: 2 }, listener });
    expect(warnings).toHaveLength(1);
  });
});
