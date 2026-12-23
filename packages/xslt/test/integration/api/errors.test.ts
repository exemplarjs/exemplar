import { type XsltApi, test } from '@test/helpers/fixtures';
import {
  createModuleResolver,
  OVERFLOW_DECLARATION,
  createOverflowOptions,
  parse,
  causeStackOverflow,
} from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XdmDocumentBuilder, type XdmValue } from '@exemplarjs/xdm';
import { XMLInputFactory } from '@exemplarjs/xml';
import {
  ExemplarErrorCode,
  type TransformListener,
  type TransformOptions,
  XsltCompiler,
  type XsltCompilerOptions,
  XsltException,
} from '@/index';

/** Where the stylesheet the tests compile is read from. */
const SYSTEM_ID = 'http://example.com/s.xsl';

/** A stylesheet whose declarations start on line 4. */
function stylesheet(declarations: string): string {
  return `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:f="urn:f" xmlns:exemplar="urn:exemplarjs:xslt">
  <xsl:output method="text"/>
  <xsl:template name="unused"/>
${declarations}
</xsl:stylesheet>`;
}

/** The XsltException an action raises. */
async function errorOfAsync(action: () => unknown): Promise<XsltException> {
  try {
    await action();
  } catch (error) {
    if (error instanceof XsltException) return error;
    throw error;
  }
  throw new Error('No error was raised');
}

/** The error compiling a stylesheet's declarations raises, read from `SYSTEM_ID`. */
function compileErrorOfAsync(
  api: XsltApi,
  declarations: string,
  options: XsltCompilerOptions = {}
): Promise<XsltException> {
  return errorOfAsync(() =>
    api.compile(new XsltCompiler(options), { text: stylesheet(declarations), systemId: SYSTEM_ID })
  );
}

/** The error running a stylesheet's declarations over a document raises, from a module the principal one includes. */
async function transformErrorOfAsync(
  api: XsltApi,
  declarations: string,
  source = '<doc/>',
  options: TransformOptions = {}
): Promise<XsltException> {
  const uriResolver = createModuleResolver(stylesheet(declarations), SYSTEM_ID);
  const principal = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:include href="s.xsl"/>
</xsl:stylesheet>`;
  const executable = await api.compile(new XsltCompiler({ resources: { uriResolver } }), principal);
  return errorOfAsync(() => api.transform(executable, parse(source), options));
}

/** Where an error was found: `line:column`. */
const lineAndColumn = ({ location }: XsltException): string => `${location?.line}:${location?.column}`;

describe('XsltException', () => {
  test('has the code, the description, and where in the stylesheet a static error was found', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      '  <xsl:template match="/"><xsl:value-of select="1 +"/></xsl:template>'
    );
    expect(error).toBeInstanceOf(XsltException);
    expect(error).toMatchObject({
      name: 'XsltException',
      code: 'XPST0003',
      attribute: 'select',
      location: { systemId: SYSTEM_ID, line: 4, column: 52 },
      valuePosition: { line: 1, column: 4 },
    });
    expect(error.description).toMatch(/^Expected an expression/v);
  });

  test('has the value error() was given', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/"><xsl:sequence select="error((), 'boom', 42)"/></xsl:template>`
    );
    expect(error).toMatchObject({ code: 'FOER0000', description: 'boom' });
    expect((error.value as XdmValue).toArray()).toEqual([expect.objectContaining({ value: 42n })]);
  });
});

describe("exemplar's own error codes", () => {
  test('EXTERNAL_FUNCTIONS_NOT_BOUND names the functions missing, undeclared and not functions', async ({ api }) => {
    const declarations = `<xsl:function name="f:missing" exemplar:external="yes"/>
      <xsl:template match="/"/>`;
    const executable = await api.compile(new XsltCompiler(), stylesheet(declarations));
    const externalFunctions = { 'Q{urn:f}other': () => 1, 'Q{urn:f}missing': 'no' as never };
    const error = await errorOfAsync(() => api.transform(executable, parse('<doc/>'), { externalFunctions }));
    expect(error.code).toBe(ExemplarErrorCode.EXTERNAL_FUNCTIONS_NOT_BOUND);
    expect(error.description).toBe(
      'External functions: the stylesheet declares no external function Q{urn:f}other; not a function: Q{urn:f}missing'
    );
    const unboundError = await errorOfAsync(() => api.transform(executable, parse('<doc/>')));
    expect(unboundError.description).toBe('External functions: no implementation was given for Q{urn:f}missing');
  });

  test('PROMISE_NOT_AWAITED is raised where a value is needed synchronously and an external function returns a promise', async ({
    run,
    api,
  }) => {
    const declarations = `<xsl:key name="k" match="a" use="w:wait(string(.))"/>
      <xsl:template match="/"><xsl:value-of select="key('k', '1')"/></xsl:template>`;
    const code = api.returnsPromises ? ExemplarErrorCode.PROMISE_NOT_AWAITED : undefined;
    expect(await run.codeOf(declarations, '<doc><a>1</a></doc>')).toBe(code);
  });

  test('STACK_OVERFLOW is raised for calls nested deeper than the stack allows, at the expression where it ran out', async ({
    api,
  }) => {
    const overflowDeclaration = `  ${OVERFLOW_DECLARATION}`;
    const callError = await transformErrorOfAsync(
      api,
      `${overflowDeclaration}
  <xsl:template match="/">
    <xsl:value-of select="f:overflow()"/>
  </xsl:template>`,
      '<doc/>',
      createOverflowOptions()
    );
    expect([callError.code, lineAndColumn(callError), callError.attribute]).toEqual([
      ExemplarErrorCode.STACK_OVERFLOW,
      '6:5',
      'select',
    ]);
    const castableDeclarations = `${overflowDeclaration}<xsl:template match="/"><xsl:value-of select="f:overflow() castable as xs:integer"/></xsl:template>`;
    const castableError = await transformErrorOfAsync(api, castableDeclarations, '<doc/>', createOverflowOptions());
    expect(castableError.code).toBe(ExemplarErrorCode.STACK_OVERFLOW);
    // A listener's own error is not in any expression of the stylesheet.
    const overflow = causeStackOverflow();
    const listener: TransformListener = {
      message: () => {
        throw overflow;
      },
    };
    const unlocated = await transformErrorOfAsync(
      api,
      '<xsl:template match="/"><xsl:message>m</xsl:message></xsl:template>',
      '<doc/>',
      { listener }
    );
    expect([unlocated.code, unlocated.location]).toEqual([ExemplarErrorCode.STACK_OVERFLOW, undefined]);
  });
});

describe('errors in expressions (XSLT §2.14)', () => {
  test('are located at the line and column where the error is written, in an expression over several lines', async ({
    api,
  }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of select="
      for $x in (1, 2, 3)
      return $x +
    "/>
  </xsl:template>`
    );
    // A syntax error at the end of the expression is at its closing quote.
    expect(lineAndColumn(error)).toBe('8:5');
    expect(error.valuePosition).toEqual({ line: 1, column: 50 });
    expect(error.message).toBe(
      'XPST0003: Expected an expression, but found the end of the expression near "…in (1, 2, 3) return $x +" ' +
        'at line 8, column 5 of http://example.com/s.xsl, at character 50 of the select attribute'
    );
  });

  test('are located at the name of an undeclared variable', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of select="
      1 +
      $nothing"/>
  </xsl:template>`
    );
    expect(error.code).toBe('XPST0008');
    expect(lineAndColumn(error)).toBe('7:7');
  });

  test('are located in an attribute value template from the start of the attribute', async ({ api }) => {
    const error = await compileErrorOfAsync(api, `  <xsl:template match="/"><out href="{1}/{2 +}"/></xsl:template>`);
    expect(error.valuePosition).toEqual({ line: 1, column: 9 });
    expect(lineAndColumn(error)).toBe('4:46');
  });

  test('are located at the expression of an attribute value template that fails, when an earlier one has its text', async ({
    api,
  }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/"><out href="{1 + 1}/{1 +}"/></xsl:template>`
    );
    expect(error.valuePosition).toEqual({ line: 1, column: 13 });
    expect(lineAndColumn(error)).toBe('4:50');
  });

  test('are located in the attribute in no namespace, not in an extension attribute of the same local name', async ({
    api,
  }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/"><xsl:value-of xmlns:x="urn:x" x:select="1 +" select="1 +"/></xsl:template>`
    );
    expect(lineAndColumn(error)).toBe('4:83');
  });

  test('are located in a pattern', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="a[
    @b = ]"/>`
    );
    expect(lineAndColumn(error)).toBe('5:10');
  });

  test('are located in a module another includes', async ({ api }) => {
    const included = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">

  <!-- The variable is declared on lines 4 and 5. -->
  <xsl:variable name="v"
    select="1 + )"/>
</xsl:stylesheet>`;
    const uriResolver = createModuleResolver(included, 'http://example.com/included.xsl');
    const error = await compileErrorOfAsync(api, '  <xsl:include href="included.xsl"/>', {
      resources: { uriResolver },
    });
    expect(error.location?.systemId).toBe('http://example.com/included.xsl');
    expect(lineAndColumn(error)).toBe('5:17');
  });

  test('are located in a package as it is compiled', async ({ api }) => {
    const library = {
      text: `<xsl:package name="urn:lib" package-version="1.0" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">

  <xsl:template name="t" visibility="public">
    <xsl:value-of select="1 +"/>
  </xsl:template>
</xsl:package>`,
      systemId: 'http://example.com/lib.xsl',
    };
    const error = await errorOfAsync(() => api.compilePackage(new XsltCompiler(), library));
    expect(error.location?.systemId).toBe('http://example.com/lib.xsl');
    expect(lineAndColumn(error)).toBe('4:30');
  });

  test('are located at their element, with the character in the value, for a shadow attribute', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/"><xsl:value-of _select="{'1 +'}"/></xsl:template>`
    );
    expect(error.code).toBe('XPST0003');
    expect(lineAndColumn(error)).toBe('4:27');
    expect(error.valuePosition).toEqual({ line: 1, column: 4 });
  });

  test('are located at their element, not in the attribute a shadow attribute replaces', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/"><xsl:value-of select="'ok'" _select="{'1 +'}"/></xsl:template>`
    );
    expect(lineAndColumn(error)).toBe('4:27');
  });

  test('are located in an external entity, not at an element of the module with the same offset', async ({ api }) => {
    const declarations = `  <xsl:variable name="v" select="12345"/>
  <xsl:template match="/">&e;</xsl:template>`;
    const text = `<!DOCTYPE xsl:stylesheet [<!ENTITY e SYSTEM "e.ent">]>\n${stylesheet(declarations)}`;
    // The entity's element starts at the offset the variable starts at in the module.
    const entity = `${' '.repeat(text.indexOf('<xsl:variable'))}<xsl:value-of select="1 +"/>`;
    const resolveEntity = () => ({ text: entity, systemId: 'http://example.com/e.ent' });
    const builder = new XdmDocumentBuilder(new XMLInputFactory({ entityResolver: { resolveEntity } }));
    const error = await errorOfAsync(() =>
      api.compile(new XsltCompiler({ resources: { builder } }), { text, systemId: SYSTEM_ID })
    );
    expect(error.location).toMatchObject({ systemId: 'http://example.com/e.ent', line: 1 });
  });

  test('in a text value template name no attribute', async ({ api }) => {
    const error = await compileErrorOfAsync(
      api,
      `  <xsl:template match="/"><out xsl:expand-text="yes">{1 +}</out></xsl:template>`
    );
    expect(error.attribute).toBeUndefined();
    expect(error.message).toMatch(/at line 4, column 27 of http:\/\/example\.com\/s\.xsl$/v);
  });

  test('are located at their element when the module cannot be read again as it was first read', async () => {
    // The entity's resolver answers with a promise, which only the first, asynchronous, reading waits for.
    const factory = new XMLInputFactory({ entityResolver: { resolveEntity: () => Promise.resolve({ text: '' }) } });
    const body = stylesheet(`  <xsl:template match="/">&e;<xsl:value-of select="1 +"/></xsl:template>`);
    const text = `<!DOCTYPE xsl:stylesheet [<!ENTITY e SYSTEM "e.ent">]>\n${body}`;
    const compiler = new XsltCompiler({ resources: { builder: new XdmDocumentBuilder(factory) } });
    await expect(compiler.compileAsync({ text, systemId: SYSTEM_ID })).rejects.toMatchObject({
      location: { line: 5, column: 30 },
      valuePosition: { line: 1, column: 4 },
    });
  });

  test('are located at their element, with the character in the attribute, when the stylesheet cannot be read again', async () => {
    const bytes = new TextEncoder().encode(
      stylesheet(`  <xsl:template match="/"><xsl:value-of select="1 +"/></xsl:template>`)
    );
    const stream = new ReadableStream<Uint8Array>({
      start: (controller) => {
        controller.enqueue(bytes);
        controller.close();
      },
    });
    await expect(new XsltCompiler().compileAsync({ stream, systemId: SYSTEM_ID })).rejects.toMatchObject({
      location: { line: 4, column: 27 },
      valuePosition: { line: 1, column: 4 },
    });
  });
});

describe('errors raised while running (XSLT §2.14)', () => {
  test('are located where the expression that raised them starts, in an expression over several lines', async ({
    api,
  }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of select="
      for $x in (1, 2, 3)
      return $x idiv 0"/>
  </xsl:template>`
    );
    expect(lineAndColumn(error)).toBe('7:14');
    expect(error.valuePosition).toEqual({ line: 1, column: 41 });
    expect(error.message).toBe(
      'FOAR0001: Integer division by zero at line 7, column 14 of http://example.com/s.xsl, ' +
        'at character 41 of the select attribute'
    );
  });

  test('are located at the call of the function that raised them', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of select="
      string(.) ||
      error(QName('', 'E'), 'boom', .)"/>
  </xsl:template>`
    );
    expect(lineAndColumn(error)).toBe('7:7');
  });

  test('are located in the expression of an attribute value template that raised them', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/"><out a="{.}{. idiv 0}"/></xsl:template>`,
      '<doc>3</doc>'
    );
    expect(error.valuePosition).toEqual({ line: 1, column: 5 });
    expect(lineAndColumn(error)).toBe('4:39');
  });

  test('are located in the module they are written in, two modules down', async ({ api }) => {
    const modules: Record<string, string> = {
      'a.xsl': stylesheet('  <xsl:include href="b.xsl"/>'),
      'b.xsl': `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="doc">
    <xsl:value-of select="
      . idiv 0"/>
  </xsl:template>
</xsl:stylesheet>`,
    };
    const uriResolver = {
      resolve: (href: string) => ({ text: modules[href] ?? '', systemId: `http://example.com/${href}` }),
    };
    const executable = await api.compile(
      new XsltCompiler({ resources: { uriResolver } }),
      stylesheet('  <xsl:import href="a.xsl"/>')
    );
    const error = await errorOfAsync(() => api.transform(executable, parse('<doc>3</doc>')));
    expect(error.location?.systemId).toBe('http://example.com/b.xsl');
    expect(lineAndColumn(error)).toBe('4:7');
  });

  test('in the principal stylesheet are located at their element, with the character in the attribute', async ({
    api,
  }) => {
    const text = stylesheet(`  <xsl:template match="/">
    <xsl:value-of select="
      for $x in (1, 2, 3)
      return $x idiv 0"/>
  </xsl:template>`);
    const executable = await api.compile(new XsltCompiler(), { text, systemId: SYSTEM_ID });
    const error = await errorOfAsync(() => api.transform(executable, parse('<doc/>')));
    expect(error.message).toBe(
      'FOAR0001: Integer division by zero at line 5, column 5 of http://example.com/s.xsl, ' +
        'at character 41 of the select attribute'
    );
  });

  test('are located at their element in a module whose resolver answers with a promise', async ({ api }) => {
    const included = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="doc"><xsl:value-of select=". idiv 0"/></xsl:template>
</xsl:stylesheet>`;
    const uriResolver = { resolve: async () => ({ text: included, systemId: 'http://example.com/included.xsl' }) };
    const executable = await new XsltCompiler({ resources: { uriResolver } }).compileAsync({
      text: stylesheet('  <xsl:include href="included.xsl"/>'),
      systemId: SYSTEM_ID,
    });
    // The resolver cannot give the module again at once, so the error is located at its element.
    const error = await errorOfAsync(() => api.transform(executable, parse('<doc>3</doc>')));
    expect(error).toMatchObject({ location: { line: 2, column: 29 }, valuePosition: { line: 1, column: 1 } });
  });

  test('are located at the call of an XSLT function that raised them', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of select="
      string(.) ||
      current-group()"/>
  </xsl:template>`
    );
    expect(error.code).toBe('XTDE1061');
    expect(lineAndColumn(error)).toBe('7:7');
  });

  test('in a function written in another attribute are not located in the attribute that calls it', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:variable name="f" select="function($x) { $x idiv 0 }"/>
  <xsl:template match="/"><xsl:value-of select="'a', $f(1)"/></xsl:template>`
    );
    expect(lineAndColumn(error)).toBe('4:49');
    expect(error.attribute).toBe('select');
    expect(error.valuePosition).toEqual({ line: 1, column: 16 });
  });

  test('from a global variable are located at its declaration, and no xsl:try catches them', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:variable name="v" as="xs:integer" select="'x'"/>
  <xsl:template match="/"><xsl:try><xsl:value-of select="$v + 1"/><xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`
    );
    expect(error.code).toBe('XTTE0570');
    expect(lineAndColumn(error)).toBe('4:3');
    expect(error.attribute).toBe('as');
  });

  test('from converting a value to the type its element declares are located at the as attribute', async ({ api }) => {
    const variableError = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:variable name="v" as="xs:integer" select="'x'"/>
    <xsl:value-of select="$v"/>
  </xsl:template>`
    );
    expect(variableError).toMatchObject({ code: 'XTTE0570', attribute: 'as' });
    expect(lineAndColumn(variableError)).toBe('5:5');
    const templateError = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/" as="xs:integer">
    <xsl:sequence select="'x'"/>
  </xsl:template>`
    );
    expect(templateError).toMatchObject({ code: 'XTTE0505', attribute: 'as' });
    expect(lineAndColumn(templateError)).toBe('4:3');
  });

  test('of an expression xsl:evaluate compiles are located at the xsl:evaluate, however it is reached', async ({
    api,
  }) => {
    const throughFunction = await transformErrorOfAsync(
      api,
      `  <xsl:function name="f:f">
    <xsl:evaluate xpath="'1 idiv 0'"/>
  </xsl:function>
  <xsl:template match="/"><xsl:value-of select="'abcdefghij', f:f()"/></xsl:template>`
    );
    expect(throughFunction).toMatchObject({ code: 'FOAR0001', attribute: undefined, valuePosition: undefined });
    expect(lineAndColumn(throughFunction)).toBe('5:5');
    const inTemplate = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of><xsl:evaluate xpath="'1 idiv 0'"/></xsl:value-of>
  </xsl:template>`
    );
    expect(lineAndColumn(inTemplate)).toBe('5:19');
    const unparsed = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:value-of><xsl:evaluate xpath="'1 +'"/></xsl:value-of>
  </xsl:template>`
    );
    expect(unparsed.code).toBe('XTDE3160');
    expect(lineAndColumn(unparsed)).toBe('5:19');
  });

  test('are located in a module whose resolver names it by a fragment of its system ID', async ({ api }) => {
    const included = `<xsl:stylesheet version="3.0" xml:id="m" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="doc"><xsl:value-of select=". idiv 0"/></xsl:template>
</xsl:stylesheet>`;
    const uriResolver = { resolve: () => ({ text: included, systemId: 'http://example.com/included.xsl#m' }) };
    const executable = await api.compile(
      new XsltCompiler({ resources: { uriResolver } }),
      stylesheet('  <xsl:include href="included.xsl"/>')
    );
    expect(lineAndColumn(await errorOfAsync(() => api.transform(executable, parse('<doc>3</doc>'))))).toBe('2:51');
  });

  test('are located at their element in a module whose resolver later answers with a promise', async ({
    api,
    skip,
  }) => {
    skip(api.isAsync, 'calls the synchronous methods alone');
    const included = `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:template match="doc"><xsl:value-of select=". idiv 0"/></xsl:template>
</xsl:stylesheet>`;
    const resolved = { text: included, systemId: 'http://example.com/included.xsl' };
    let calls = 0;
    // The resolver answers at once while compiling, then with a promise, which is abandoned.
    const uriResolver = { resolve: () => (calls++ === 0 ? resolved : Promise.resolve(resolved)) };
    const executable = new XsltCompiler({ resources: { uriResolver } }).compile(
      stylesheet('  <xsl:include href="included.xsl"/>')
    );
    const error = await errorOfAsync(() => executable.transform(parse('<doc>3</doc>')));
    expect(error).toMatchObject({ location: { line: 2, column: 29 }, valuePosition: { line: 1, column: 1 } });
    expect(calls).toBe(2);
  });

  test('in the result of a stylesheet function are located at the function, however it is called', async ({ api }) => {
    const declarations = `  <xsl:function name="f:f" as="xs:integer">
    <xsl:param name="p"/>
    <xsl:sequence select="$p"/>
  </xsl:function>`;
    for (const instruction of ['<xsl:sequence select="f:f(.)"/>', '<xsl:if test="f:f(.)">y</xsl:if>']) {
      const template = `<xsl:template match="/">${instruction}</xsl:template>`;
      const error = await transformErrorOfAsync(api, `${declarations}\n  ${template}`, '<doc>x</doc>');
      expect(error.code).toBe('XTTE0780');
      expect(lineAndColumn(error)).toBe('4:3');
      expect(error.attribute).toBe('as');
    }
  });

  test('of an attempt that wrote output are located at its xsl:try', async ({ api }) => {
    const error = await transformErrorOfAsync(
      api,
      `  <xsl:template match="/">
    <xsl:try rollback-output="no"><a/><xsl:sequence select="error()"/><xsl:catch>caught</xsl:catch></xsl:try>
  </xsl:template>`
    );
    expect(error.code).toBe('XTDE3530');
    expect(lineAndColumn(error)).toBe('5:5');
  });
});

describe("errors raised by an instruction's own work are located at the instruction (XSLT §2.14)", () => {
  /** A row: what it shows, the declarations, the code raised, and where: `line:column`. */
  type LocatedRow = [name: string, declarations: string, code: string, at: string];

  test.for<LocatedRow>([
    [
      'an attribute at the top of a result, the template body',
      `  <xsl:template match="/">
    <xsl:attribute name="a"/>
  </xsl:template>`,
      'SENR0001',
      '5:5',
    ],
    [
      'a function item at the top of a result, after other content',
      `  <xsl:template match="/">
    <xsl:text>a</xsl:text>
    <xsl:sequence select="abs#1"/>
  </xsl:template>`,
      'SENR0001',
      '6:5',
    ],
    [
      "an attribute after an element's children",
      `  <xsl:template match="/">
    <out><b/>
      <xsl:attribute name="a"/></out>
  </xsl:template>`,
      'XTDE0410',
      '6:7',
    ],
    [
      'an attribute added to a document node',
      `  <xsl:template match="/">
    <xsl:document>
      <xsl:attribute name="a"/>
    </xsl:document>
  </xsl:template>`,
      'XTDE0420',
      '6:7',
    ],
    [
      'a function item in an element',
      `  <xsl:template match="/">
    <out>
      <xsl:sequence select="abs#1"/>
    </out>
  </xsl:template>`,
      'XTDE0450',
      '6:7',
    ],
    [
      'an attribute from a template applied further down, at the instruction in that template',
      `  <xsl:template match="/">
    <out><b/><xsl:apply-templates/></out>
  </xsl:template>
  <xsl:template match="doc">
    <xsl:attribute name="a"/>
  </xsl:template>`,
      'XTDE0410',
      '8:5',
    ],
    [
      'an attribute from a template rule with a parameter, at the instruction in that template',
      `  <xsl:template match="/">
    <out><b/><xsl:apply-templates/></out>
  </xsl:template>
  <xsl:template match="doc">
    <xsl:param name="p" select="1"/>
    <xsl:attribute name="a"/>
  </xsl:template>`,
      'XTDE0410',
      '9:5',
    ],
    [
      'an attribute from a named template with a parameter, at the instruction in that template',
      `  <xsl:template match="/">
    <out><b/><xsl:call-template name="t"/></out>
  </xsl:template>
  <xsl:template name="t">
    <xsl:param name="p" select="1"/>
    <xsl:attribute name="a"/>
  </xsl:template>`,
      'XTDE0410',
      '9:5',
    ],
    [
      'a value its parameter cannot take, at the xsl:call-template that passes it',
      `  <xsl:template match="/">
    <out><xsl:call-template name="t"><xsl:with-param name="p" select="data(/doc/@a)"/></xsl:call-template></out>
  </xsl:template>
  <xsl:template name="t">
    <xsl:param name="p" as="xs:integer"/>
  </xsl:template>`,
      'XTTE0590',
      '5:10',
    ],
    [
      'a required tunnel parameter given no value, at the xsl:call-template',
      `  <xsl:template match="/">
    <out><xsl:call-template name="t"/></out>
  </xsl:template>
  <xsl:template name="t">
    <xsl:param name="p" tunnel="yes" required="yes"/>
  </xsl:template>`,
      'XTDE0700',
      '5:10',
    ],
    [
      'a required parameter given no value, at the xsl:apply-templates',
      `  <xsl:template match="/">
    <out><xsl:apply-templates/></out>
  </xsl:template>
  <xsl:template match="doc">
    <xsl:param name="p" required="yes"/>
  </xsl:template>`,
      'XTDE0700',
      '5:10',
    ],
    [
      'an attribute whose computed name is not a name',
      `  <xsl:template match="/">
    <out>
      <xsl:attribute name="{'1'}"/>
    </out>
  </xsl:template>`,
      'XTDE0850',
      '6:7',
    ],
    [
      "an error in a literal result element's attribute after its attribute sets, which keeps its location",
      `  <xsl:attribute-set name="s"><xsl:attribute name="x">1</xsl:attribute></xsl:attribute-set>
  <xsl:template match="/">
    <out xsl:use-attribute-sets="s" a="{error()}"/>
  </xsl:template>`,
      'FOER0000',
      '6:41',
    ],
    [
      'an attribute after children, in content where an unused variable is left out',
      `  <xsl:template match="/">
    <out>
      <xsl:variable name="unused" select="1"/>
      <b/>
      <xsl:attribute name="a"/>
    </out>
  </xsl:template>`,
      'XTDE0410',
      '8:7',
    ],
    [
      'a function item in an element whose content has an xsl:on-empty',
      `  <xsl:template match="/">
    <out>
      <xsl:sequence select="abs#1"/>
      <xsl:on-empty>empty</xsl:on-empty>
    </out>
  </xsl:template>`,
      'XTDE0450',
      '6:7',
    ],
    [
      'a function item in an element, the only instruction of an xsl:if',
      `  <xsl:template match="/">
    <out>
      <xsl:if test="true()">
        <xsl:sequence select="abs#1"/>
      </xsl:if>
    </out>
  </xsl:template>`,
      'XTDE0450',
      '7:9',
    ],
    [
      'a function item in an element, the only instruction of an xsl:when',
      `  <xsl:template match="/">
    <out>
      <xsl:choose>
        <xsl:when test="true()">
          <xsl:sequence select="abs#1"/>
        </xsl:when>
      </xsl:choose>
    </out>
  </xsl:template>`,
      'XTDE0450',
      '8:11',
    ],
    [
      'a function item, the only instruction in a literal result element with attributes',
      `  <xsl:template match="/">
    <out a="1">
      <xsl:sequence select="abs#1"/>
    </out>
  </xsl:template>`,
      'XTDE0450',
      '6:7',
    ],
    [
      'a function item, the only instruction in xsl:element',
      `  <xsl:template match="/">
    <xsl:element name="out">
      <xsl:sequence select="abs#1"/>
    </xsl:element>
  </xsl:template>`,
      'XTDE0450',
      '6:7',
    ],
    [
      "an error in a literal result element's attribute, which keeps its location in the attribute",
      `  <xsl:template match="/">
    <out a="{error()}"><b/></out>
  </xsl:template>`,
      'FOER0000',
      '5:14',
    ],
    [
      'what xsl:on-completion makes, at xsl:on-completion',
      `  <xsl:template match="/">
    <xsl:iterate select="1">
      <xsl:on-completion>
        <xsl:attribute name="a"/>
      </xsl:on-completion>
    </xsl:iterate>
  </xsl:template>`,
      'SENR0001',
      '6:7',
    ],
    [
      'what xsl:break makes, at xsl:break',
      `  <xsl:template match="/">
    <xsl:iterate select="1">
      <xsl:break>
        <xsl:attribute name="a"/>
      </xsl:break>
    </xsl:iterate>
  </xsl:template>`,
      'SENR0001',
      '6:7',
    ],
  ])('for %s', async ([_, declarations, code, at], { api }) => {
    const error = await transformErrorOfAsync(api, declarations);
    expect(error.code).toBe(code);
    expect(lineAndColumn(error)).toBe(at);
  });

  test('after an earlier instruction called an external function that may be async', async ({ api }) => {
    const declarations = `  <xsl:function name="f:pause" as="empty-sequence()" exemplar:external="yes"/>
  <xsl:template match="/">
    <out><b/><xsl:sequence select="f:pause()"/>
      <xsl:attribute name="a"/></out>
  </xsl:template>`;
    const options = { externalFunctions: { 'Q{urn:f}pause': () => api.toCallbackResult([]) } };
    const error = await transformErrorOfAsync(api, declarations, '<doc/>', options);
    expect(error.code).toBe('XTDE0410');
    expect(lineAndColumn(error)).toBe('7:7');
  });

  test('of the only instruction of a body, after a call of an external function that may be async', async ({ api }) => {
    const declarations = `  <xsl:function name="f:pause" as="empty-sequence()" exemplar:external="yes"/>
  <xsl:template match="/">
    <xsl:sequence select="f:pause(), abs#1"/>
  </xsl:template>`;
    const options = { externalFunctions: { 'Q{urn:f}pause': () => api.toCallbackResult([]) } };
    const error = await transformErrorOfAsync(api, declarations, '<doc/>', options);
    expect(error.code).toBe('SENR0001');
    expect(lineAndColumn(error)).toBe('6:5');
  });
});

describe('errors raised in place of another', () => {
  test.for<[string, string, string, string]>([
    [
      'XTTE0570 for a value that does not fit the type a variable declares',
      `<xsl:template match="/"><xsl:variable name="v" as="xs:integer" select="'x'"/><xsl:value-of select="$v"/></xsl:template>`,
      'XTTE0570',
      'XPTY0004',
    ],
    [
      'XTDE3530 for an error after an attempt wrote output',
      `<xsl:template match="/"><xsl:try rollback-output="no"><a/><xsl:sequence select="1 idiv 0"/><xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`,
      'XTDE3530',
      'FOAR0001',
    ],
    [
      'SERE0008 for a character the encoding cannot write',
      `<xsl:template match="/"><xsl:variable name="c"><xsl:comment>caf&#xE9;</xsl:comment></xsl:variable><xsl:value-of select="serialize($c, map { 'encoding': 'us-ascii' })"/></xsl:template>`,
      'SERE0008',
      'WRITE_ENCODING',
    ],
    [
      'XTDE3160 for an expression xsl:evaluate cannot compile',
      `<xsl:template match="/"><xsl:evaluate xpath="'1 +'"/></xsl:template>`,
      'XTDE3160',
      'XPST0003',
    ],
    [
      'XTDE1030 for sort keys that cannot be compared',
      `<xsl:template match="/"><xsl:for-each select="(1, 'a')"><xsl:sort select="."/></xsl:for-each></xsl:template>`,
      'XTDE1030',
      'XPTY0004',
    ],
    [
      'XTDE1140 for a regular expression that cannot be translated',
      `<xsl:template match="/"><xsl:analyze-string select="'a'" regex="{'('}"><xsl:matching-substring/></xsl:analyze-string></xsl:template>`,
      'XTDE1140',
      'RegexError',
    ],
  ])('keep the error they replace as their cause: %s', async ([_, declarations, code, causeCode], { api }) => {
    const error = await transformErrorOfAsync(api, declarations);
    expect(error.code).toBe(code);
    expect(codeOfCause(error)).toBe(causeCode);
  });

  test('keep the error they replace as their cause: XTSE0340 for a pattern that cannot be parsed', async ({ api }) => {
    const error = await compileErrorOfAsync(api, '<xsl:template match="a["/>');
    expect(error.code).toBe('XTSE0340');
    expect(codeOfCause(error)).toBe('XPST0003');
  });
});

/** The code of an error's cause, or its class name when it has no code. */
function codeOfCause({ cause }: XsltException): unknown {
  const { code, name } = (cause ?? {}) as { code?: unknown; name?: unknown };
  return code ?? name;
}
