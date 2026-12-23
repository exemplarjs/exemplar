import { test } from '@test/helpers/fixtures';
import { stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { isAtomicValue, isNode, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { itemsToJS, type TransformListener, XsltCompiler, type XsltException, type XsltMessage } from '@/index';

/** A listener that records each message, trace, warning and error, as `kind: text`, in the list it gives. */
function createRecordingListener(): { listener: TransformListener; recorded: string[] } {
  const recorded: string[] = [];
  const listener: TransformListener = {
    message: ({ text, terminate, errorCode }: XsltMessage) =>
      void recorded.push(`message: ${text} ${terminate} ${errorCode}`),
    trace: ({ label }) => void recorded.push(`trace: ${label}`),
    warning: (warning: XsltException) => void recorded.push(`warning: ${warning.code}`),
    error: (error: XsltException) => void recorded.push(`error: ${error.code}`),
  };
  return { listener, recorded };
}

/** A listener that keeps each warning as `code attribute line cause-code`, and each message as `message: code`. */
function createWarningRecordingListener(): { listener: TransformListener; recorded: string[] } {
  const recorded: string[] = [];
  const listener: TransformListener = {
    message: ({ errorCode }) => void recorded.push(`message: ${errorCode}`),
    warning: ({ code, attribute, location, cause }) =>
      void recorded.push(`${code} ${attribute} ${location?.line} ${(cause as { code?: string } | undefined)?.code}`),
    error: ({ code }) => void recorded.push(`error: ${code}`),
  };
  return { listener, recorded };
}

describe('messages (XSLT §23.1)', () => {
  test('give the listener the content, its text, and how the stylesheet marked it', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:template match="/">
        <xsl:message select="w:wait('one')"/>
        <xsl:message error-code="Q{{urn:app}}E1"><a>two</a></xsl:message>
        <xsl:message><xsl:sequence select="w:wait(doc)"/></xsl:message>done</xsl:template>`;
    expect(await run(declarations, '<doc>three</doc>', { listener })).toBe('done');
    expect(recorded).toEqual([
      'message: one false XTMM9000',
      'message: two false Q{urn:app}E1',
      'message: three false XTMM9000',
    ]);
  });

  test('give the content as nodes and values', async ({ run }) => {
    const contents: XdmValue[] = [];
    const listener: TransformListener = { message: ({ content }) => void contents.push(content) };
    await run(`<xsl:template match="/"><xsl:message select="1, doc"/></xsl:template>`, '<doc/>', { listener });
    const [atomic, node] = contents[0] as XdmValue;
    expect([contents.length, isAtomicValue(atomic as XdmItem), isNode(node as XdmItem)]).toEqual([1, true, true]);
  });

  test('that terminate reach the listener before the error they raise', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:template match="/"><xsl:message terminate="yes" error-code="Q{{urn:app}}STOP">stop</xsl:message></xsl:template>`;
    expect(await run.codeOf(declarations, '<doc/>', { listener })).toBe('Q{urn:app}STOP');
    expect(recorded).toEqual(['message: stop true Q{urn:app}STOP', 'error: Q{urn:app}STOP']);
  });
});

describe('calls of fn:trace (F&O §3.2.1)', () => {
  test('give the listener the value and its label, and leave the value as it is', async ({ run }) => {
    const traces: unknown[] = [];
    const listener: TransformListener = { trace: ({ value, label }) => void traces.push([itemsToJS(value), label]) };
    const declarations = `<xsl:template match="/"><xsl:value-of select="trace((1, 2), 'sum of') => sum()"/>
      <xsl:value-of select="trace(w:wait('x'))"/></xsl:template>`;
    expect(await run(declarations, '<doc/>', { listener })).toBe('3x');
    expect(traces).toEqual([
      [[1, 2], 'sum of'],
      [['x'], undefined],
    ]);
  });

  test('in a static expression give the listener of the compiler', async ({ api }) => {
    const { listener, recorded } = createRecordingListener();
    await api.compile(
      new XsltCompiler({ listener }),
      stylesheet(`<xsl:param name="p" static="yes" select="trace(1, 'static')"/>`)
    );
    expect(recorded).toEqual(['trace: static']);
  });

  test.for<[string, string, string[]]>([
    ['by default', '', ['trace: inner']],
    ['with enable-trace true', ", 'enable-trace': true()", ['trace: inner']],
    ['with enable-trace false', ", 'enable-trace': false()", []],
  ])('in a run fn:transform starts reach the caller %s', async ([_, option, expected], { run }) => {
    const { listener, recorded } = createRecordingListener();
    const inner = stylesheet(
      `<xsl:template match="/"><r><xsl:sequence select="trace(1, 'inner')"/></r></xsl:template>`
    );
    const declarations = `<xsl:param name="inner"/><xsl:template match="/">
      <xsl:sequence select="transform(map { 'stylesheet-text': $inner, 'source-node': .${option} })?output"/></xsl:template>`;
    await run(declarations, '<doc/>', { listener, parameters: { inner } });
    expect(recorded).toEqual(expected);
  });
});

describe('what a listener throws', () => {
  /** A listener that treats warnings as errors, throwing each warning it is given. */
  const WARNINGS_AS_ERRORS_LISTENER: TransformListener = {
    warning: (warning) => {
      throw warning;
    },
  };
  /** A rule for the document that tries the body given, writing `caught` for an error it catches. */
  const tryDeclarations = (body: string) =>
    `<xsl:mode on-multiple-match="use-last" warning-on-multiple-match="yes"/><xsl:template match="doc">first</xsl:template>
    <xsl:template match="doc">last</xsl:template><xsl:template match="/"><xsl:try>${body}<xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`;

  test.for<[string, string, TransformListener]>([
    [
      'a coded error, from a message',
      '<xsl:message>m</xsl:message>',
      {
        message: () => {
          throw Object.assign(new Error('logger down'), { code: 'LOGGER_DOWN' });
        },
      },
    ],
    [
      'the warning it was given, as a listener that treats warnings as errors does',
      '<xsl:apply-templates select="doc"/>',
      WARNINGS_AS_ERRORS_LISTENER,
    ],
  ])('ends the run with %s, which xsl:try does not catch', async ([_, body, listener], { run }) => {
    const code = await run.codeOf(tryDeclarations(body), '<doc/>', { listener });
    expect(code).toBe(listener.message === undefined ? 'XTDE0540' : 'LOGGER_DOWN');
  });

  test('ends the run that called fn:transform, which xsl:try does not catch', async ({ run }) => {
    const listener = WARNINGS_AS_ERRORS_LISTENER;
    const inner = stylesheet(tryDeclarations('<xsl:apply-templates select="doc"/>'));
    const fnTransformInTry = `<xsl:param name="inner"/><xsl:template match="/"><xsl:try>
      <xsl:value-of select="transform(map { 'stylesheet-text': $inner, 'source-node': . })?output"/><xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`;
    expect(await run.codeOf(fnTransformInTry, '<doc/>', { listener, parameters: { inner } })).toBe('XTDE0540');
  });
});

describe('warnings', () => {
  test("give XTDE0555 for the items no rule matches in a mode that warns, each message once (exemplar's choice)", async ({
    run,
  }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:mode warning-on-no-match="yes"/><xsl:template match="/"><xsl:apply-templates select="w:wait(doc/*)"/></xsl:template>`;
    expect(await run(declarations, '<doc><a/><a/><b/></doc>', { listener })).toBe('');
    expect(recorded).toEqual(['warning: XTDE0555', 'warning: XTDE0555']);
  });

  test('give XTDE0540 when two rules match, in a mode that warns', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:mode on-multiple-match="use-last" warning-on-multiple-match="yes"/>
      <xsl:template match="doc">first</xsl:template><xsl:template match="doc">last</xsl:template>`;
    expect(await run(declarations, '<doc/>', { listener })).toBe('last');
    expect(recorded).toEqual(['warning: XTDE0540']);
  });

  test('do not stop the run, and are not made for a listener with no warning method', async ({ run }) => {
    const declarations = `<xsl:mode warning-on-no-match="yes"/><xsl:template match="doc"><xsl:apply-templates select="*"/>done</xsl:template>`;
    expect(await run(declarations, '<doc><a/></doc>', { listener: {} })).toBe('done');
  });
});

describe('warnings of errors the stylesheet recovers from', () => {
  test('give the code of an error in a pattern, taken as no match (§5.5.4), once for each pattern and code', async ({
    run,
  }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const declarations = `<xsl:variable name="limit" select="1 idiv 0"/>
<xsl:template match="item[$limit]">big</xsl:template>
<xsl:template match="doc/item[xs:integer(@n) gt 1]">many</xsl:template>
<xsl:template match="item">small</xsl:template>
<xsl:template match="/"><xsl:apply-templates select="w:wait(doc/item)"/></xsl:template>`;
    const source = '<doc><item n="one"/><item n="two"/></doc>';
    expect(await run(declarations, source, { listener })).toBe('smallsmall');
    expect(recorded.toSorted()).toEqual(['FOAR0001 match 6 FOAR0001', 'FORG0001 match 7 FORG0001']);
  });

  test('give the code of an error in the test of an assertion, which then fails (§23.2)', async ({ run }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const declarations = `<xsl:template match="/">
<xsl:assert test="1 idiv 0">bad</xsl:assert></xsl:template>`;
    const assertions = { enableAssertions: true };
    expect(await run.codeOf(declarations, '<doc/>', { listener }, assertions)).toBe('XTMM9001');
    expect(recorded).toEqual(['FOAR0001 test 6 FOAR0001', 'error: XTMM9001']);
  });

  test('give the code of an error in the content of a message, which is then given empty', async ({ run }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const declarations = `<xsl:template match="/">
<xsl:message select="1 idiv 0"/>done</xsl:template>`;
    expect(await run(declarations, '<doc/>', { listener })).toBe('done');
    expect(recorded).toEqual(['FOAR0001 undefined 6 FOAR0001', 'message: XTMM9000']);
  });

  test('give the code of an error-code of a message that is not an EQName, for which XTMM9000 is used (§23.1)', async ({
    run,
  }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const declarations = `<xsl:template match="/">
<xsl:message error-code="not a name">m</xsl:message>done</xsl:template>`;
    expect(await run(declarations, '<doc/>', { listener })).toBe('done');
    expect(recorded).toEqual(['XTSE0020 error-code 6 XTSE0020', 'message: XTMM9000']);
  });
});

describe('errors', () => {
  test('give the listener the static error that ends a compilation, with its location', async ({ api }) => {
    const recorded: string[] = [];
    const listener: TransformListener = {
      error: ({ code, location }) => void recorded.push(`${code} ${location?.line}`),
    };
    const compiling = api.compile(new XsltCompiler({ listener }), stylesheet('<xsl:template/>'));
    await expect(compiling).rejects.toMatchObject({ code: 'XTSE0500' });
    expect(recorded).toEqual(['XTSE0500 4']);
  });

  test('give the listener the dynamic error that ends a run, as it is raised', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:template match="/"><xsl:value-of select="w:wait(1) idiv 0"/></xsl:template>`;
    expect(await run.codeOf(declarations, '<doc/>', { listener })).toBe('FOAR0001');
    expect(recorded).toEqual(['error: FOAR0001']);
  });

  test('that xsl:try catches do not reach the listener', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:template match="/"><xsl:try><xsl:value-of select="w:wait(1) idiv 0"/><xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`;
    expect(await run(declarations, '<doc/>', { listener })).toBe('caught');
    expect(recorded).toEqual([]);
  });

  test('from callFunction reach the listener too', async ({ api }) => {
    const { listener, recorded } = createRecordingListener();
    const executable = await api.compile(
      new XsltCompiler(),
      stylesheet('<xsl:function name="f:f" visibility="public"><xsl:sequence select="1 idiv 0"/></xsl:function>')
    );
    await expect(api.callFunction(executable, 'Q{urn:f}f', [], { listener })).rejects.toMatchObject({
      code: 'FOAR0001',
    });
    expect(recorded).toEqual(['error: FOAR0001']);
  });
});

describe('the runs fn:transform starts', () => {
  /** A stylesheet that warns of two rules matching, writes a message, and then gives what `ending` adds. */
  const innerStylesheet = (ending: string) =>
    stylesheet(`<xsl:mode on-multiple-match="use-last" warning-on-multiple-match="yes"/>
      <xsl:template match="doc">first</xsl:template>
      <xsl:template match="doc"><xsl:message>nested</xsl:message>${ending}last</xsl:template>`);

  /** A template that runs the stylesheet in `$inner` twice, on the document. */
  const FN_TRANSFORM_TWICE = `<xsl:param name="inner"/><xsl:template match="/">
      <xsl:value-of select="(1, 2) ! transform(map { 'stylesheet-text': $inner, 'source-node': current() })?output"/></xsl:template>`;

  /** A template that runs the stylesheet in `$inner` on the document, with the options given. */
  const fnTransformTemplate = (options = '') => `<xsl:param name="inner"/><xsl:template match="/">
    <xsl:value-of select="transform(map { 'stylesheet-text': $inner, 'source-node': . ${options} })?output"/></xsl:template>`;

  test.for<[string, string, string, string[]]>([
    ['give the listener their messages and warnings', '', '', ['warning: XTDE0540', 'message: nested false XTMM9000']],
    [
      'give the listener a terminating message, and its error once',
      '<xsl:message terminate="yes">stop</xsl:message>',
      '',
      ['warning: XTDE0540', 'message: nested false XTMM9000', 'message: stop true XTMM9000', 'error: XTMM9000'],
    ],
    [
      "give no messages with enable-messages false, though one still terminates (exemplar's choice)",
      '<xsl:message terminate="yes">stop</xsl:message>',
      ", 'enable-messages': false()",
      ['warning: XTDE0540', 'error: XTMM9000'],
    ],
  ])('%s', async ([_, ending, options, expected], { run }) => {
    const { listener, recorded } = createRecordingListener();
    await run.codeOf(fnTransformTemplate(options), '<doc/>', {
      listener,
      parameters: { inner: innerStylesheet(ending) },
    });
    expect(recorded).toEqual(expected);
  });

  test("give the listener each warning once in the caller's run, however many runs make it", async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    expect(await run(FN_TRANSFORM_TWICE, '<doc/>', { listener, parameters: { inner: innerStylesheet('') } })).toBe(
      'last last'
    );
    expect(recorded).toEqual(['warning: XTDE0540', 'message: nested false XTMM9000', 'message: nested false XTMM9000']);
  });

  test("give the listener a warning's location and cause, once in the caller's run", async ({ run }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const inner = stylesheet(`<xsl:variable name="limit" select="1 idiv 0"/>
<xsl:template match="doc[$limit]">big</xsl:template>
<xsl:template match="doc">small</xsl:template>`);
    expect(await run(FN_TRANSFORM_TWICE, '<doc/>', { listener, parameters: { inner } })).toBe('small small');
    expect(recorded).toEqual(['FOAR0001 match 5 FOAR0001']);
  });

  test('give an error the stylesheet recovers from once for its location and code, whatever the values', async ({
    run,
  }) => {
    const { listener, recorded } = createWarningRecordingListener();
    const inner = stylesheet(`<xsl:template match="doc[xs:integer(@n) gt 1]">big</xsl:template>
<xsl:template match="doc">small</xsl:template>`);
    const fnTransformOnTwoSources = `<xsl:param name="inner"/><xsl:template match="/">
      <xsl:value-of select="('one', 'two') ! transform(map { 'stylesheet-text': $inner,
        'source-node': parse-xml('&lt;doc n=&quot;' || . || '&quot;/>') })?output"/></xsl:template>`;
    expect(await run(fnTransformOnTwoSources, '<doc/>', { listener, parameters: { inner } })).toBe('small small');
    expect(recorded).toEqual(['FORG0001 match 4 FORG0001']);
  });
});

describe('secondary results of a run with no resultDocumentHandler', () => {
  /** A stylesheet that writes a secondary result to each URI given. */
  const resultDocumentsTemplate = (...uris: string[]) =>
    `<xsl:template name="xsl:initial-template" match="/"><p/>${uris
      .map((uri) => `<xsl:result-document href="${uri}"><q/></xsl:result-document>`)
      .join('')}</xsl:template>`;

  test('are not warned of when there are none, or a handler takes them', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    await run(resultDocumentsTemplate(), '<doc/>', { listener });
    await run(resultDocumentsTemplate('a.xml'), '<doc/>', { listener, resultDocumentHandler: () => undefined });
    expect(recorded).toEqual([]);
  });

  test('are not warned of in a run fn:transform starts, which gives them to its caller', async ({ run }) => {
    const { listener, recorded } = createRecordingListener();
    const declarations = `<xsl:param name="inner"/><xsl:template match="/">
      <xsl:value-of select="map:keys(transform(map { 'stylesheet-text': $inner }))" xmlns:map="http://www.w3.org/2005/xpath-functions/map"/></xsl:template>`;
    const result = await run(declarations, '<doc/>', {
      listener,
      parameters: { inner: stylesheet(resultDocumentsTemplate('a.xml')) },
    });
    expect(result.split(' ').toSorted()).toEqual(['a.xml', 'output']);
    expect(recorded).toEqual([]);
  });
});
