import { createDocumentResources, test, type XsltApi } from '@test/helpers/fixtures';
import { rootTemplate, stylesheet } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { ERROR_NAMESPACE } from '@exemplarjs/xpath/internal';
import { XsltCompiler } from '@/index';

/** The attribute that declares a function external. */
const EXTERNAL = 'exemplar:external="yes"';

/** Creates an implementation that fails with `thrown`, FOER0000 by default, as the mode answers: a rejected promise in `async with promises`. */
function createFailingFunction(
  api: XsltApi,
  thrown: unknown = Object.assign(new Error('refused'), { code: 'FOER0000' })
): () => unknown {
  return () => {
    const answered = api.toCallbackResult(thrown);
    if (answered instanceof Promise)
      return answered.then((reason) => {
        throw reason;
      });
    throw thrown;
  };
}

/** The documents the resolver gives. */
const DOCUMENTS = { 'http://example.com/a.xml': '<a v="1"/>', 'http://example.com/b.xml': '<b v="2"/>' };

describe('external functions', () => {
  const DECLARATIONS = `
    <xsl:function name="f:user" as="map(*)?" ${EXTERNAL}><xsl:param name="id" as="xs:string"/></xsl:function>
    <xsl:function name="f:twice" as="xs:integer" ${EXTERNAL}><xsl:param name="n" as="xs:integer"/><xsl:sequence select="$n * 2"/></xsl:function>
    <xsl:variable name="first" select="f:user('a')?name"/>
    ${rootTemplate('<out first="{$first}"><xsl:for-each select="//u"><name><xsl:value-of select="f:user(@id)?name"/></name></xsl:for-each><xsl:value-of select="f:twice(4)"/></out>')}`;
  const SOURCE = '<l><u id="a"/><u id="b"/></l>';
  const USERS = new Map([
    ['a', new Map([['name', 'Ann']])],
    ['b', new Map([['name', 'Bob']])],
  ]);

  test('call the JavaScript functions bound to them, or their body when none is', async ({ run, api }) => {
    const externalFunctions = { 'Q{urn:f}user': (id: string) => api.toCallbackResult(USERS.get(id)) };
    expect(await run(DECLARATIONS, SOURCE, { externalFunctions })).toBe(
      '<out first="Ann"><name>Ann</name><name>Bob</name>8</out>'
    );
  });

  test('call the function bound in place of the body', async ({ run, api }) => {
    const externalFunctions = {
      'Q{urn:f}user': (id: string) => api.toCallbackResult(USERS.get(id)),
      'Q{urn:f}twice': (n: number) => api.toCallbackResult(n * 3),
    };
    expect(await run(DECLARATIONS, SOURCE, { externalFunctions })).toBe(
      '<out first="Ann"><name>Ann</name><name>Bob</name>12</out>'
    );
  });

  test('name every missing and undeclared function before anything runs', async ({ api }) => {
    const executable = await api.compile(new XsltCompiler(), stylesheet(DECLARATIONS));
    const externalFunctions = { 'Q{urn:f}usr': () => 1 };
    await expect(api.transform(executable, undefined, { externalFunctions })).rejects.toThrow(
      /no implementation was given for Q\{urn:f\}user; the stylesheet declares no external function Q\{urn:f\}usr/v
    );
  });

  test.for<[string, string, string, string]>([
    ['as a list, for a parameter that takes many items', 'xs:integer*', '(1, 2)', '[1,2]'],
    ['as a value, for a parameter that takes one item', 'xs:integer', '1', '1'],
    ['as undefined, for a parameter given no item', 'xs:integer?', '()', 'undefined'],
  ])('are given their arguments %s', async ([_, type, argument, expected], { run, api }) => {
    const call = `<xsl:value-of select="f:show(${argument})"/>`;
    const declarations = `<xsl:function name="f:show" as="xs:string" ${EXTERNAL}><xsl:param name="v" as="${type}"/></xsl:function>
      ${rootTemplate(call)}`;
    const externalFunctions = {
      'Q{urn:f}show': (value: unknown) =>
        api.toCallbackResult(
          JSON.stringify(value, (_key, each: unknown) => (typeof each === 'bigint' ? Number(each) : each)) ??
            'undefined'
        ),
    };
    expect(await run(declarations, '<doc/>', { externalFunctions })).toBe(expected);
  });

  test('raise the errors they throw, which xsl:try catches', async ({ run, api }) => {
    const declarations = `<xsl:function name="f:ext" as="xs:string" ${EXTERNAL}/>
      ${rootTemplate('<r><xsl:try><xsl:value-of select="f:ext()"/><xsl:catch errors="err:FOER0000" xmlns:err="http://www.w3.org/2005/xqt-errors">caught</xsl:catch></xsl:try></r>')}`;
    expect(
      await run(declarations, '<doc/>', { externalFunctions: { 'Q{urn:f}ext': createFailingFunction(api) } })
    ).toBe('<r>caught</r>');
  });

  test('raise the error of a global variable they fail in where it is read, not in an xsl:try around the read', async ({
    run,
    api,
  }) => {
    const declarations = `<xsl:function name="f:ext" as="xs:string" ${EXTERNAL}/><xsl:variable name="g" select="f:ext()"/>
      ${rootTemplate('<r><xsl:try><xsl:value-of select="$g"/><xsl:catch>caught</xsl:catch></xsl:try></r>')}`;
    expect(
      await run.codeOf(declarations, '<doc/>', { externalFunctions: { 'Q{urn:f}ext': createFailingFunction(api) } })
    ).toBe('FOER0000');
  });
});

describe('what external functions throw (XSLT XTDE1420, §5.5.4)', () => {
  const DECLARATION = `<xsl:function name="f:ext" as="xs:boolean" ${EXTERNAL}/><xsl:output method="text"/>`;
  const ERR_CODE_AND_DESCRIPTION =
    'namespace-uri-from-QName($err:code), local-name-from-QName($err:code), $err:description';
  /** Calls `f:ext` in xsl:try, writing the code and description of the error it catches. */
  const CALL_IN_TRY =
    DECLARATION +
    rootTemplate(
      `<xsl:try><xsl:value-of select="f:ext()"/><xsl:catch select="${ERR_CODE_AND_DESCRIPTION}"/></xsl:try>`
    );
  /** Calls `f:ext` in a pattern. */
  const CALL_IN_PATTERN = `${DECLARATION}${rootTemplate('<xsl:apply-templates select="doc/a"/>')}
    <xsl:template match="a[f:ext()]">matched</xsl:template><xsl:template match="a">no match</xsl:template>`;
  /** Calls `f:ext` where nothing catches what it raises. */
  const UNCAUGHT_CALL = `${DECLARATION}${rootTemplate('<xsl:sequence select="f:ext()"/>')}`;

  test.for<[string, unknown, string]>([
    [
      'an error with a code, which it keeps',
      Object.assign(new Error('refused'), { code: 'FOER0000' }),
      `${ERROR_NAMESPACE} FOER0000 refused`,
    ],
    [
      'an error with a code in a namespace',
      Object.assign(new Error('own'), { code: 'Q{urn:x}MINE' }),
      'urn:x MINE own',
    ],
    ['an error with no code, as XTDE1420', new TypeError('a bug'), `${ERROR_NAMESPACE} XTDE1420 a bug`],
    ['a value that is no error, as XTDE1420', 'oops', `${ERROR_NAMESPACE} XTDE1420 oops`],
  ])('give xsl:try %s, and are no match in a pattern', async ([_, thrown, caught], { run, api }) => {
    // A pattern is matched at once, so the function it calls throws rather than giving a promise.
    const throwing = () => {
      throw thrown;
    };
    const results = await Promise.all([
      run(CALL_IN_TRY, '<doc/>', { externalFunctions: { 'Q{urn:f}ext': createFailingFunction(api, thrown) } }),
      run(CALL_IN_PATTERN, '<doc><a/></doc>', { externalFunctions: { 'Q{urn:f}ext': throwing } }),
    ]);
    expect(results).toEqual([caught, 'no match']);
  });

  test('end the run they are not caught in with XTDE1420, whose cause is what they threw', async ({ run, api }) => {
    const thrown = new TypeError('a bug');
    const externalFunctions = { 'Q{urn:f}ext': createFailingFunction(api, thrown) };
    const failure: unknown = await run(UNCAUGHT_CALL, '<doc/>', { externalFunctions }).catch((error: unknown) => error);
    expect(failure).toMatchObject({ code: 'XTDE1420', cause: thrown });
  });
});

describe('what an async run awaits', () => {
  test.for<[string, string, string]>([
    ['the item xsl:copy selects', `<xsl:copy select="w:wait('p')"/>`, 'p'],
    [
      'the keys and values of xsl:map-entry',
      `<xsl:variable name="m" as="map(*)"><xsl:map><xsl:map-entry key="w:wait('p')" select="w:wait('v')"/></xsl:map></xsl:variable><xsl:value-of select="$m?p"/>`,
      'v',
    ],
    [
      'the parameters of xsl:iterate and xsl:next-iteration',
      `<xsl:iterate select="1 to 2"><xsl:param name="s" select="w:wait('p')"/><xsl:value-of select="$s"/><xsl:next-iteration><xsl:with-param name="s" select="w:wait('p') || '!'"/></xsl:next-iteration></xsl:iterate>`,
      'pp!',
    ],
    [
      'the parameters and context item of xsl:evaluate',
      `<xsl:evaluate xpath="'$x'"><xsl:with-param name="x" select="w:wait('p')"/></xsl:evaluate> <xsl:evaluate xpath="'string(.)'" context-item="w:wait('q')"/>`,
      'p q',
    ],
    ['the value xsl:number writes', `<xsl:number value="w:wait(3)"/>`, '3'],
    [
      'current() after an async expression',
      `<xsl:for-each select="doc/x"><v><xsl:value-of select="(w:wait('p'), current()/@id)"/></v></xsl:for-each>`,
      '<v>p a</v><v>p b</v>',
    ],
    [
      'a function whose dynamic call names a variable of its own, though a global of that name holds a map',
      `<xsl:value-of select="f:g()"/>`,
      'p',
    ],
    [
      'a variable built from a long loop',
      `<xsl:variable name="n" as="xs:integer*"><xsl:for-each select="1 to 500"><xsl:sequence select="w:wait(.)"/></xsl:for-each></xsl:variable><xsl:value-of select="sum($n)"/>`,
      '125250',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    const functions = `<xsl:variable name="m" as="map(*)" select="map{}"/>
      <xsl:function name="f:g"><xsl:sequence select="let $m := w:wait#1 return $m('p')"/></xsl:function>`;
    expect(
      await run(functions + rootTemplate(body), '<doc><x id="a"/><x id="b"/></doc>', {
        yieldInterval: Number.MIN_VALUE,
      })
    ).toBe(expected);
  });

  test('runs a function body in the unnamed mode, not the mode it was called from, after an async call', async ({
    run,
  }) => {
    const declarations = `<xsl:function name="f:g"><xsl:param name="n"/><xsl:sequence select="w:wait('p')"/><xsl:apply-templates select="$n" mode="#current"/></xsl:function>
      <xsl:template match="/"><xsl:apply-templates select="doc" mode="m"/></xsl:template>
      <xsl:template match="doc" mode="m"><r><xsl:sequence select="f:g(x)"/></r></xsl:template>
      <xsl:template match="x" mode="m">in m</xsl:template><xsl:template match="x">unnamed</xsl:template>`;
    expect(await run(declarations, '<doc><x/></doc>')).toBe('<r>punnamed</r>');
  });

  test.for<[string, string, string]>([
    [
      'the documents document() and stream-available() read',
      `<r><xsl:value-of select="document('http://example.com/a.xml')/a/@v, document('http://example.com/b.xml')/b/@v"/><xsl:value-of select="stream-available('http://example.com/a.xml')"/></r>`,
      '<r>1 2true</r>',
    ],
    [
      'the documents read in functions, globals, variables and sort keys',
      `<r><xsl:variable name="b"><xsl:value-of select="f:read('http://example.com/b.xml')"/></xsl:variable>
        <xsl:for-each select="'http://example.com/b.xml', 'http://example.com/a.xml'"><xsl:sort select="f:read(.)"/><xsl:value-of select="."/></xsl:for-each>|<xsl:value-of select="$a, $b"/></r>`,
      '<r>http://example.com/a.xmlhttp://example.com/b.xml|1 2</r>',
    ],
    [
      'the documents patterns read by a literal URI, fetched before the run',
      `<r><xsl:apply-templates select="doc('http://example.com/a.xml')/a"/></r>`,
      '<r>found 1</r>',
    ],
    [
      'the documents and globals xsl:number select reads, fetched before the run',
      `<r><xsl:number select="doc('http://example.com/b.xml')/b"/><xsl:number select="$a/.."/></r>`,
      '<r>11</r>',
    ],
    ['the documents a function merges', `<xsl:value-of select="f:merged()"/>`, '1'],
  ])('%s', async ([_, body, expected], { run, api }) => {
    const declarations = `<xsl:function name="f:read"><xsl:param name="uri"/><xsl:sequence select="doc($uri)/*/@v"/></xsl:function>
      <xsl:variable name="a" select="f:read('http://example.com/a.xml')"/>
      <xsl:template match="doc('http://example.com/a.xml')/a">found <xsl:value-of select="@v"/></xsl:template>
      <xsl:function name="f:merged">
        <xsl:merge><xsl:merge-source for-each-source="'http://example.com/a.xml'" select="*"><xsl:merge-key select="@v"/></xsl:merge-source>
          <xsl:merge-action><xsl:value-of select="current-merge-group()/@v"/></xsl:merge-action></xsl:merge>
      </xsl:function>${rootTemplate(body)}`;
    expect(await run(declarations, '<doc/>', { resources: createDocumentResources(api, DOCUMENTS) })).toBe(expected);
  });

  test('fetches nothing before the run for unreachable code, a fallback checked only for its static errors', async ({
    run,
    api,
  }) => {
    const requested: string[] = [];
    const resolve = (href: string) => {
      requested.push(href);
      return api.toCallbackResult(undefined);
    };
    const declarations = `<xsl:variable name="g" select="doc('http://example.com/b.xml')"/>
      <xsl:key name="k" match="doc"><xsl:sequence select="1"><xsl:fallback><xsl:value-of select="$g, doc('http://example.com/a.xml')"/></xsl:fallback></xsl:sequence></xsl:key>
      ${rootTemplate('<r/>')}`;
    expect(await run(declarations, '<doc/>', { resources: { uriResolver: { resolve } } })).toBe('<r/>');
    expect(requested).toEqual([]);
  });

  test('awaits the message of an assertion that fails', async ({ run }) => {
    const declarations = rootTemplate(
      '<xsl:assert test="false()"><xsl:value-of select="w:wait(\'message\')"/></xsl:assert>'
    );
    const failure = run(declarations, '<doc/>', {}, { enableAssertions: true });
    await expect(failure).rejects.toMatchObject({ code: 'XTMM9001', message: expect.stringContaining('message') });
  });

  test.for<[string, string]>([
    ['an instruction attribute', '<xsl:element name="{w:wait(\'e\')}"/>'],
    [
      'an instruction attribute in xsl:try, which xsl:catch does not catch',
      '<xsl:try><xsl:element name="{w:wait(\'e\')}"/><xsl:catch>caught</xsl:catch></xsl:try>',
    ],
    [
      'an instruction attribute in the content of a message',
      '<xsl:message><xsl:element name="{w:wait(\'e\')}"/></xsl:message>',
    ],
  ])('raises PROMISE_NOT_AWAITED where %s is async, and only then', async ([_, body], { run, api }) => {
    const code = await run.codeOf(rootTemplate(body));
    expect(code).toBe(api.returnsPromises ? 'PROMISE_NOT_AWAITED' : undefined);
  });

  test('raises PROMISE_NOT_AWAITED where an instruction attribute awaits a document read that fails, leaving no rejection unhandled', async ({
    run,
    api,
  }) => {
    const body = `<xsl:element name="{doc('http://example.com/' || local-name(/*) || '.xml')/*/name()}"/>`;
    const code = await run.codeOf(rootTemplate(body), '<doc/>', { resources: createDocumentResources(api, DOCUMENTS) });
    expect(code).toBe(api.returnsPromises ? 'PROMISE_NOT_AWAITED' : 'FODC0002');
  });
});
