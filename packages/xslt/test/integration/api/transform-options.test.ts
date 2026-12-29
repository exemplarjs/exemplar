import { type Runner, test } from '@test/helpers/fixtures';
import { codeOfAsync, elementA, parse, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XdmAtomicValue } from '@exemplarjs/xdm';
import { InvalidArgumentError, type ResultDocument, type TransformOptions, XsltCompiler } from '@/index';

/** A text output, so that results compare as plain strings. */
const TEXT_OUTPUT = '<xsl:output method="text"/>';

describe('the parameters option (XSLT §9.5)', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:param name="size" select="'default'"/><xsl:param name="Q{urn:app}mode"/>
    <xsl:template match="/"><xsl:value-of select="$size, $Q{urn:app}mode"/></xsl:template>`;

  test.for<[string, Record<string, unknown>, string]>([
    ['none given', {}, 'default '],
    ['by name', { size: 'large' }, 'large '],
    ['by expanded name', { size: 2n, 'Q{urn:app}mode': 'dark' }, '2 dark'],
  ])('sets stylesheet parameters, %s', async ([_, parameters, expected], { run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { parameters })).toBe(expected);
  });

  test.for<[string, string, Record<string, unknown>, string]>([
    ['XTDE0050 for a required parameter not given', '<xsl:param name="p" required="yes"/>', {}, 'XTDE0050'],
    ['XTTE0590 for a value of the wrong type', '<xsl:param name="p" as="xs:integer"/>', { p: 'x' }, 'XTTE0590'],
  ])('raises %s', async ([_, param, parameters, code], { run }) => {
    expect(
      await run.codeOf(`${param}<xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>`, '<doc/>', {
        parameters,
      })
    ).toBe(code);
  });
});

describe('the initialTemplate option (XSLT §2.3.4)', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:template match="/">rule</xsl:template>
    <xsl:template name="main">main <xsl:value-of select="w:wait(name(*))"/></xsl:template>
    <xsl:template name="Q{urn:app}main">app</xsl:template>
    <xsl:template name="xsl:initial-template">initial</xsl:template>`;

  test.for<[string, string]>([
    ['main', 'main doc'],
    ['Q{urn:app}main', 'app'],
    ['Q{http://www.w3.org/1999/XSL/Transform}initial-template', 'initial'],
  ])('starts at the template %s, with the source as its context item', async ([initialTemplate, expected], { run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { initialTemplate })).toBe(expected);
  });

  test('raises XTDE0040 for a template the stylesheet does not have', async ({ run }) => {
    expect(await run.codeOf(DECLARATIONS, '<doc/>', { initialTemplate: 'missing' })).toBe('XTDE0040');
  });

  test.for<[string, TransformOptions]>([
    ['main', { initialTemplate: 'main' }],
    ['xsl:initial-template', {}],
  ])(
    'gives %s the global context item as its context item when there is no source',
    async ([name, options], { api }) => {
      const declarations = `${TEXT_OUTPUT}<xsl:template name="${name}"><xsl:value-of select="name(*)"/></xsl:template>`;
      const executable = await api.compile(new XsltCompiler(), stylesheet(declarations));
      const globalContextItem = parse('<doc/>');
      expect(await api.transform(executable, undefined, { ...options, globalContextItem })).toBe('doc');
      expect(await api.transform(executable, null, { ...options, globalContextItem })).toBe('doc');
    }
  );

  test('is not given with an initialMatchSelection', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(`<xsl:template name="main"/>`));
    const options = { initialTemplate: 'main', initialMatchSelection: [parse('<doc/>')] };
    await expect(api.transform(executable, undefined, options)).rejects.toThrow(InvalidArgumentError);
  });
});

describe('the initialMode option (XSLT §2.3.3)', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:mode name="m"/><xsl:template match="/">default</xsl:template>
    <xsl:template match="/" mode="m">m <xsl:apply-templates mode="#current"/></xsl:template>
    <xsl:template match="doc" mode="m"><xsl:value-of select="w:wait(name())"/></xsl:template>`;

  test('applies templates in the mode named', async ({ run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { initialMode: 'm' })).toBe('m doc');
    expect(await run(DECLARATIONS, '<doc/>', { initialMode: '#unnamed' })).toBe('default');
  });

  test('raises XTDE0045 for a mode no xsl:mode declares and no template rule is in', async ({ run }) => {
    expect(await run.codeOf(DECLARATIONS, '<doc/>', { initialMode: 'other' })).toBe('XTDE0045');
  });

  test('raises XTDE0044 for no source or initialMatchSelection, even with a global context item', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet('<xsl:mode name="m"/>'));
    const options = { initialMode: 'm', globalContextItem: parse('<doc/>') };
    expect(await codeOfAsync(() => api.transform(executable, undefined, options))).toBe('XTDE0044');
  });
});

describe('the templateParameters and tunnelParameters options (XSLT §2.3.3, §2.3.4)', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:template match="/">
      <xsl:param name="p" select="'unset'"/><xsl:value-of select="$p"/>|<xsl:apply-templates/></xsl:template>
    <xsl:template match="doc"><xsl:param name="t" tunnel="yes" select="'unset'"/><xsl:value-of select="w:wait($t)"/></xsl:template>
    <xsl:template name="main"><xsl:param name="p" as="xs:integer"/><xsl:value-of select="$p + 1"/></xsl:template>`;

  test('give the parameters of the template rule the run starts with', async ({ run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { templateParameters: { p: 'given' } })).toBe('given|unset');
  });

  test('give tunnel parameters, which reach templates further down', async ({ run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { tunnelParameters: { t: 'tunnelled' } })).toBe('unset|tunnelled');
  });

  test('give the parameters of the initial template, converted to their types', async ({ run }) => {
    expect(await run(DECLARATIONS, '<doc/>', { initialTemplate: 'main', templateParameters: { p: 1n } })).toBe('2');
    const wrongType = { initialTemplate: 'main', templateParameters: { p: 'x' } };
    expect(await run.codeOf(DECLARATIONS, '<doc/>', wrongType)).toBe('XTTE0590');
  });
});

describe('the initialMatchSelection option (XSLT §2.3.3)', () => {
  test('gives the items templates are first applied to, in place of the source', async ({ run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:template match="/">document</xsl:template>
      <xsl:template match=".[. instance of xs:integer]"><xsl:value-of select="w:wait(. * 10)"/>,</xsl:template>`;
    const initialMatchSelection = [XdmAtomicValue.integer(1), XdmAtomicValue.integer(2)];
    expect(await run(declarations, '<doc/>', { initialMatchSelection })).toBe('10,20,');
  });

  test("lets the document of every node it gives be read by its URI, as the source's can be", async ({ run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:template match="a"><xsl:value-of select="doc(document-uri(/)) is /"/>,</xsl:template>`;
    const initialMatchSelection = ['a', 'b'].map((name) =>
      elementA(parse('<doc><a/></doc>', `http://example.com/${name}.xml`))
    );
    expect(await run(declarations, '<doc/>', { initialMatchSelection })).toBe('true,true,');
  });
});

describe('the globalContextItem option (XSLT §2.3.2)', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:variable name="root" select="name(/*)"/>
    <xsl:template match="/"><xsl:value-of select="$root, name(*)"/></xsl:template>`;

  test("gives the item global variables are evaluated with, the source's root by default", async ({ run }) => {
    expect(await run(DECLARATIONS, '<doc/>')).toBe('doc doc');
    const globalContextItem = parse('<other/>');
    expect(await run(DECLARATIONS, '<doc/>', { globalContextItem })).toBe('other doc');
  });

  /** Templates that write what the global context item is, a document or an element's name, then the name of the node they match. */
  const GLOBAL_CONTEXT_ITEM_DECLARATIONS = `${TEXT_OUTPUT}<xsl:variable name="g" select="if (. instance of document-node()) then 'document' else name(.)"/>
    <xsl:template match="*"><xsl:value-of select="$g, name()"/></xsl:template>`;

  test('is the root of a source that is an element, by default (XSLT §2.3.3)', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(GLOBAL_CONTEXT_ITEM_DECLARATIONS));
    const a = elementA(parse('<doc><a/></doc>'));
    expect(await api.transform(executable, a)).toBe('document a');
  });

  test('is absent when templates are applied to items instead of a source, unless the option sets it (XSLT §2.3.2)', async ({
    api,
  }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(GLOBAL_CONTEXT_ITEM_DECLARATIONS));
    const a = elementA(parse('<doc><a/></doc>'));
    expect(await codeOfAsync(() => api.applyTemplates(executable, [a]))).toBe('XPDY0002');
    const initialMatchSelection = [a];
    expect(await codeOfAsync(() => api.transform(executable, undefined, { initialMatchSelection }))).toBe('XPDY0002');
    const globalContextItem = a.root;
    expect(await api.transform(executable, undefined, { initialMatchSelection, globalContextItem })).toBe('document a');
  });

  test("lets its document be read by its URI, as the source's can be", async ({ run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:variable name="g" select="."/>
      <xsl:template match="/"><xsl:value-of select="doc(document-uri($g)) is $g, doc(document-uri(.)) is ."/></xsl:template>`;
    const globalContextItem = parse('<other/>', 'http://example.com/other.xml');
    expect(await run(declarations, '<doc/>', { globalContextItem })).toBe('true true');
  });
});

describe('the resources option', () => {
  const DECLARATIONS = `${TEXT_OUTPUT}<xsl:template match="/">
      <xsl:value-of select="doc('http://example.com/a.xml')/*, unparsed-text('http://example.com/t.txt')"/></xsl:template>`;

  test('supplies the documents and text the stylesheet reads, through a resolver that may answer later', async ({
    run,
    api,
  }) => {
    const texts: Record<string, string> = {
      'http://example.com/a.xml': '<a>doc</a>',
      'http://example.com/t.txt': 'text',
    };
    const resources = {
      uriResolver: { resolve: (href: string) => api.toCallbackResult({ text: texts[href] as string }) },
    };
    expect(await run(DECLARATIONS, '<doc/>', { resources })).toBe('doc text');
  });

  test('supplies documents known in advance', async ({ run }) => {
    const documents = new Map([['http://example.com/a.xml', parse('<a>known</a>')]]);
    const resources = { documents, uriResolver: { resolve: () => ({ text: 'text' }) } };
    expect(await run(DECLARATIONS, '<doc/>', { resources })).toBe('known text');
  });
});

describe('the externalFunctions option', () => {
  test('binds the functions the stylesheet declares external, by expanded name', async ({ run, api }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:function name="f:twice" as="xs:integer" exemplar:external="yes">
        <xsl:param name="n" as="xs:integer"/></xsl:function>
      <xsl:template match="/"><xsl:value-of select="f:twice(21)"/></xsl:template>`;
    const externalFunctions = { 'Q{urn:f}twice': (n: number) => api.toCallbackResult(n * 2) };
    expect(await run(declarations, '<doc/>', { externalFunctions })).toBe('42');
  });
});

describe('the yieldInterval option', () => {
  /** How long to wait once a timer is set, in milliseconds, so that it is due when the loop first yields. */
  const TIMER_DUE = 5;
  const SET_TIMER = '<xsl:sequence select="f:set-timer()"/>';
  /** Sets the timer again in a body's first run, so that only a yield between runs of the body lets it fire. */
  const SET_TIMER_IN_FIRST = `<xsl:if test="position() = 1">${SET_TIMER}</xsl:if>`;
  /** A stylesheet that sets a timer, runs a loop, then asks whether the timer has fired. */
  const timerDeclarations = (loop: string) => `${TEXT_OUTPUT}<xsl:mode name="m"/><xsl:template match="." mode="m"/>
    <xsl:function name="f:set-timer" exemplar:external="yes"/>
    <xsl:function name="f:timer-fired" exemplar:external="yes"/>
    <xsl:template name="countdown"><xsl:param name="n"/>
      <xsl:if test="$n gt 0"><xsl:call-template name="countdown">
        <xsl:with-param name="n" select="$n - 1"/></xsl:call-template></xsl:if></xsl:template>
    <xsl:template match="/">${SET_TIMER}${loop}<xsl:sequence select="f:timer-fired()"/></xsl:template>`;

  /** What that stylesheet gives for a loop, run with the yield interval given. */
  async function runWithTimer(run: Runner, loop: string, yieldInterval: number): Promise<string> {
    let timer: ReturnType<typeof setTimeout> | undefined;
    let timerFired = false;
    const setTimer = () => {
      clearTimeout(timer);
      timerFired = false;
      timer = setTimeout(() => (timerFired = true), 0);
      const due = performance.now() + TIMER_DUE;
      while (performance.now() < due);
    };
    const result = await run(timerDeclarations(loop), '<doc/>', {
      yieldInterval,
      externalFunctions: { 'Q{urn:f}set-timer': setTimer, 'Q{urn:f}timer-fired': () => timerFired },
    });
    clearTimeout(timer);
    return result;
  }

  test.for<[name: string, loop: string]>([
    ['xsl:for-each', '<xsl:for-each select="1 to 1000"><xsl:if test=". mod 500 = 0"><n/></xsl:if></xsl:for-each>'],
    ['xsl:iterate', '<xsl:iterate select="1 to 1000"/>'],
    ['xsl:apply-templates', '<xsl:apply-templates select="1 to 1000" mode="m"/>'],
    [
      'xsl:sort',
      `<xsl:variable name="e"><xsl:for-each select="1 to 1000"><e/></xsl:for-each></xsl:variable>
        <xsl:perform-sort select="$e/e"><xsl:sort select="."/></xsl:perform-sort>`,
    ],
    [
      'xsl:merge',
      `<xsl:merge><xsl:merge-source select="1 to 1000"><xsl:merge-key select="1"/></xsl:merge-source>
        <xsl:merge-action/></xsl:merge>`,
    ],
    ['xsl:for-each-group keys', '<xsl:for-each-group select="1 to 1000" group-by="1"/>'],
    ['xsl:for-each-group patterns', '<xsl:for-each-group select="1 to 1000" group-starting-with=".[. lt 0]"/>'],
    [
      'xsl:call-template',
      '<xsl:call-template name="countdown"><xsl:with-param name="n" select="300"/></xsl:call-template>',
    ],
    [
      'xsl:for-each-group groups',
      `<xsl:for-each-group select="1 to 1000" group-starting-with=".">${SET_TIMER_IN_FIRST}</xsl:for-each-group>`,
    ],
    [
      'xsl:merge groups',
      `<xsl:merge><xsl:merge-source select="1 to 1000"><xsl:merge-key select="."/></xsl:merge-source>
        <xsl:merge-action>${SET_TIMER_IN_FIRST}</xsl:merge-action></xsl:merge>`,
    ],
    [
      'xsl:analyze-string',
      `<xsl:analyze-string select="string-join((1 to 1000) ! 'a')" regex="a">
        <xsl:matching-substring>${SET_TIMER_IN_FIRST}</xsl:matching-substring></xsl:analyze-string>`,
    ],
  ])(
    'yields to the event loop in %s under the asynchronous methods, unless it is 0',
    async ([_, loop], { run, api }) => {
      // The interval has passed whenever the clock is read.
      expect(await runWithTimer(run, loop, Number.MIN_VALUE)).toBe(String(api.isAsync));
      expect(await runWithTimer(run, loop, 0)).toBe('false');
    }
  );

  test('does not yield before the interval has passed', async ({ run }) => {
    const loop = '<xsl:call-template name="countdown"><xsl:with-param name="n" select="100"/></xsl:call-template>';
    expect(await runWithTimer(run, loop, 60_000)).toBe('false');
  });
});

describe('the temporal option (XPath §2.1.2)', () => {
  const temporal = { currentDateTime: new Date('2024-02-29T12:00:00Z'), implicitTimezone: '+01:00' };

  test.for<[string, string, string]>([
    ['current-dateTime()', 'current-dateTime()', '2024-02-29T13:00:00+01:00'],
    ['current-date(), after a call that may be async', 'w:wait(current-date())', '2024-02-29+01:00'],
    ['implicit-timezone()', 'implicit-timezone()', 'PT1H'],
    ['comparisons', "xs:time('12:00:00') eq xs:time('11:00:00Z')", 'true'],
    ['a global variable', '$global', '2024'],
  ])('sets the clock and timezone of %s', async ([_, select, expected], { run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:variable name="global" select="year-from-date(current-date())"/>
      <xsl:template match="/"><xsl:value-of select="${select}"/></xsl:template>`;
    expect(await run(declarations, '<doc/>', { temporal })).toBe(expected);
  });

  test('sets the timezone xsl:sort compares dates without one in', async ({ run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:template match="/">
        <xsl:for-each select="xs:dateTime('2024-01-01T12:00:00'), xs:dateTime('2024-01-01T11:30:00Z')">
          <xsl:sort select="."/><xsl:value-of select="minutes-from-dateTime(.), ''"/>
        </xsl:for-each></xsl:template>`;
    expect(await run(declarations, '<doc/>', { temporal })).toBe('0 30 ');
    expect(await run(declarations, '<doc/>', { temporal: { implicitTimezone: 0 } })).toBe('30 0 ');
  });

  test('does not reach static expressions, which compiling evaluates', async ({ run }) => {
    const declarations = `${TEXT_OUTPUT}<xsl:variable name="compiled" static="yes" select="year-from-date(current-date())"/>
      <xsl:template match="/"><xsl:value-of select="$compiled gt 2024"/></xsl:template>`;
    expect(await run(declarations, '<doc/>', { temporal })).toBe('true');
  });
});

describe('the baseOutputURI and resultDocumentHandler options (XSLT §25)', () => {
  const DECLARATIONS = `<xsl:template match="/"><main><xsl:value-of select="current-output-uri()"/></main>
      <xsl:result-document href="part.xml"><part><xsl:value-of select="w:wait(current-output-uri())"/></part></xsl:result-document>
    </xsl:template>`;

  test('resolve the URIs results are written to, and receive each secondary result', async ({ run }) => {
    const results: ResultDocument[] = [];
    const options = {
      baseOutputURI: 'http://example.com/out/main.xml',
      resultDocumentHandler: (result: ResultDocument) => void results.push(result),
    };
    expect(await run(DECLARATIONS, '<doc/>', options)).toBe('<main>http://example.com/out/main.xml</main>');
    expect(results.map((result) => [result.uri, result.serialize()])).toEqual([
      ['http://example.com/out/part.xml', '<part>http://example.com/out/part.xml</part>'],
    ]);
  });

  test("leave the URIs as written without a base output URI (exemplar's choice)", async ({ run }) => {
    const uris: string[] = [];
    expect(await run(DECLARATIONS, '<doc/>', { resultDocumentHandler: (result) => void uris.push(result.uri) })).toBe(
      '<main/>'
    );
    expect(uris).toEqual(['part.xml']);
  });
});
