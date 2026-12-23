import { describe, expect, it } from 'vitest';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { XsltCompiler } from '@/index';
import {
  toAsyncResolver,
  BASE_URI,
  codeOf,
  createCollectingListener,
  compileCodeOf,
  errorOf,
  createModuleResolver,
  parse,
  stylesheet,
  transform,
  transformModules,
} from '../helpers/transform.ts';

describe('shadow attributes (XSLT §3.13.2)', () => {
  it('are not evaluated on an element use-when leaves out', () => {
    const declarations = `<xsl:variable name="x" use-when="false()" _select="{$undeclared}"/>
      <xsl:template match="/">ok</xsl:template>`;
    expect(compileCodeOf(declarations)).toBe(undefined);
  });

  it('give use-when its value before it is evaluated', () => {
    const declarations = `<xsl:template match="/"><xsl:value-of _use-when="{'false()'}" select="'left out'"/>kept</xsl:template>`;
    expect(transform(declarations)).toBe('kept');
  });
});

describe('static expressions (XSLT §9.7)', () => {
  /** What a stylesheet gives whose principal module includes sub/a.xsl, a module of some declarations. */
  const transformIncluding = (included: string): string =>
    transformModules('main.xsl', {
      'main.xsl': '<xsl:param name="main" static="yes" select="1"/><xsl:include href="sub/a.xsl"/>',
      'sub/a.xsl': included,
    });

  it('have the base URI of the module they are written in', () => {
    const included = `<xsl:variable name="base" static="yes" select="static-base-uri()"/>
      <xsl:template match="/"><xsl:value-of select="$base"/></xsl:template>`;
    expect(transformIncluding(included)).toBe('http://example.com/sub/a.xsl');
  });

  it('give shadow attributes the base URI of the module they are written in', () => {
    const included = `<xsl:variable name="base" static="yes" _select="'{static-base-uri()}'"/>
      <xsl:template match="/"><xsl:value-of select="$base"/></xsl:template>`;
    expect(transformIncluding(included)).toBe('http://example.com/sub/a.xsl');
  });
});

describe('conditional element exclusion (XSLT §3.13.1)', () => {
  it('happens after whitespace stripping, so whitespace kept beside an excluded element stays', () => {
    const template =
      '<xsl:template name="t" xml:space="preserve"> <xsl:if use-when="false()"/><xsl:param name="p"/></xsl:template>';
    expect(compileCodeOf(template)).toBe('XTSE0010');
  });
});

/** A template rule that writes the value of `$p`. */
const VALUE_OF_P = '<xsl:template match="/"><xsl:value-of select="$p"/></xsl:template>';

describe('static variables declared again (XSLT §9.6)', () => {
  /** The code of the error a principal module raises that imports `imp.xsl`, which declares `$v` with `imported`; undefined when it compiles. */
  const redeclarationCode = (imported: string, principal: string): unknown =>
    codeOf(() =>
      transformModules('main.xsl', {
        'main.xsl': `<xsl:import href="imp.xsl"/>${principal}<xsl:template match="/"/>`,
        'imp.xsl': imported,
      })
    );

  it('raise XTSE3450 for a parameter that was a variable where it was declared before', () => {
    const imported = '<xsl:variable name="v" static="yes" select="1"/>';
    expect(redeclarationCode(imported, '<xsl:variable name="v" static="yes" select="1"/>')).toBe(undefined);
    expect(redeclarationCode(imported, '<xsl:param name="v" static="yes" select="1"/>')).toBe('XTSE3450');
  });

  it('accept values that are identical: atomic values of one type and equal, and the same nodes (F&O §1.7)', () => {
    const atomic = `<xsl:variable name="v" static="yes" select="1, 'a'"/>`;
    expect(redeclarationCode(atomic, atomic)).toBe(undefined);
    const node = '<xsl:variable name="v" static="yes" select="$w"/>';
    const imported = `<xsl:variable name="w" static="yes" select="parse-xml('&lt;a/&gt;')"/>${node}`;
    expect(redeclarationCode(imported, node)).toBe(undefined);
    expect(redeclarationCode(imported, `<xsl:variable name="v" static="yes" select="$w/a"/>`)).toBe('XTSE3450');
  });

  it('raise XTSE3450 for values of one string value but different types, which are not identical (F&O §1.7)', () => {
    const imported = '<xsl:variable name="v" static="yes" select="1"/>';
    expect(redeclarationCode(imported, `<xsl:variable name="v" static="yes" select="'1'"/>`)).toBe('XTSE3450');
    expect(redeclarationCode(imported, '<xsl:variable name="v" static="yes" select="1.0"/>')).toBe('XTSE3450');
    const notANumber = `<xsl:variable name="v" static="yes" select="number('NaN')"/>`;
    expect(redeclarationCode(notANumber, notANumber)).toBe('XTSE3450');
  });

  it('raise XTSE3450 for a value that holds a function item, a map or an array included', () => {
    for (const select of ['true#0', 'map { 1: 2 }', '[1]']) {
      const declaration = `<xsl:variable name="v" static="yes" select="${select}"/>`;
      expect(redeclarationCode(declaration, declaration)).toBe('XTSE3450');
    }
  });

  it('are passed over in a module the earlier declaration imports, through modules it includes and imports', () => {
    const result = transformModules('main.xsl', {
      'main.xsl': `<xsl:param name="p" static="yes" select="1"/><xsl:variable name="q" select="$p + 1"/><xsl:include href="inc.xsl"/>
        <xsl:template match="/"><xsl:value-of select="$q"/></xsl:template>`,
      'inc.xsl': '<xsl:import href="imp.xsl"/>',
      'imp.xsl': '<xsl:import href="deeper.xsl"/>',
      'deeper.xsl': '<xsl:param name="p" static="yes" select="5"/>',
    });
    expect(result).toBe('2');
  });

  it("raise XTDE0050 for a required parameter given no value, though one of higher precedence masks it (XSLT §2.3.2, exemplar's choice)", () => {
    const run = () =>
      transformModules('main.xsl', {
        'main.xsl': `<xsl:param name="p" static="yes" select="1"/><xsl:include href="inc.xsl"/>${VALUE_OF_P}`,
        'inc.xsl': '<xsl:import href="imp.xsl"/>',
        'imp.xsl': '<xsl:param name="p" static="yes" required="yes"/>',
      });
    expect(codeOf(run)).toBe('XTDE0050');
  });
});

describe('static parameters (XSLT §9.6, §2.3.2)', () => {
  /** What `$p` of a type is when the compiler is given a JavaScript value for it. */
  const transformWithStaticParameter = (type: string, value: unknown): string =>
    transform(
      `<xsl:param name="p" static="yes" as="${type}"/>${VALUE_OF_P}`,
      '<doc/>',
      {},
      { staticParameters: { p: value } }
    );

  it('take a JavaScript value converted to their type, and raise XTTE0590 for one it cannot take', () => {
    expect(transformWithStaticParameter('xs:integer', 3)).toBe('3');
    expect(transformWithStaticParameter('xs:date', '2024-05-01')).toBe('2024-05-01');
    expect(transformWithStaticParameter('xs:integer?', null)).toBe('');
    expect(errorOf(() => transformWithStaticParameter('xs:integer', 'three'))).toMatchObject({
      name: 'XsltException',
      code: 'XTTE0590',
      description: 'The parameter $p: "three" is not a valid xs:integer',
      location: { line: 4 },
    });
    expect(codeOf(() => transformWithStaticParameter('xs:integer', [3, 4]))).toBe('XTTE0590');
  });

  it('raise InvalidArgumentError for a value XPath has no type for, and XTTE0570 for a variable not of its type', () => {
    expect(() => transformWithStaticParameter('xs:integer', Symbol('p'))).toThrow(InvalidArgumentError);
    expect(compileCodeOf('<xsl:variable name="v" static="yes" as="xs:integer" select="1, 2"/>')).toBe('XTTE0570');
  });

  it('are warned of when the compiler is given one the stylesheet does not declare, or declares as not static', () => {
    const { listener, warnings } = createCollectingListener();
    const compiler = new XsltCompiler({ staticParameters: { p: 1, q: 2, drfat: 3 }, listener });
    compiler.compile(stylesheet('<xsl:param name="p" static="yes"/><xsl:param name="q"/>'));
    expect(warnings.map(({ code, description }) => [code, description])).toEqual([
      ['PARAMETERS_NOT_DECLARED', 'Static parameters ignored: the stylesheet declares no static parameter q, drfat'],
    ]);
  });

  it('raise XTSE0010 for one with no name, which is required', () => {
    expect(compileCodeOf('<xsl:param static="yes" select="1"/>')).toBe('XTSE0010');
    expect(compileCodeOf('<xsl:variable static="yes" select="1"/>')).toBe('XTSE0010');
  });

  it('raise XTSE0010 for a required one with a select attribute', () => {
    expect(compileCodeOf('<xsl:param name="p" static="yes" required="yes" select="1"/>')).toBe('XTSE0010');
  });

  it('raise XTDE0050 for a required one given no value, and take the value given', () => {
    const declarations = `<xsl:param name="p" static="yes" required="yes"/>${VALUE_OF_P}`;
    expect(codeOf(() => transform(declarations, '<doc/>', {}, { staticParameters: {} }))).toBe('XTDE0050');
    expect(transform(declarations, '<doc/>', {}, { staticParameters: { p: 'given' } })).toBe('given');
  });

  it('raise XTDE0050 for an implicitly mandatory one given no value', () => {
    const declarations = `<xsl:param name="p" static="yes" as="xs:integer"/>${VALUE_OF_P}`;
    expect(codeOf(() => transform(declarations, '<doc/>', {}, { staticParameters: {} }))).toBe('XTDE0050');
  });

  it('raise nothing for an implicitly mandatory one that a declaration of higher precedence masks (XSLT §2.3.2)', () => {
    const result = transformModules('main.xsl', {
      'main.xsl': `<xsl:param name="p" static="yes" select="1"/><xsl:include href="inc.xsl"/>${VALUE_OF_P}`,
      'inc.xsl': '<xsl:import href="imp.xsl"/>',
      'imp.xsl': '<xsl:param name="p" static="yes" as="xs:integer"/>',
    });
    expect(result).toBe('1');
  });

  it('raise XTTE0590 for a default not of their type, unless they are given a value (XSLT §9.2.1)', () => {
    const declarations = `<xsl:param name="p" static="yes" as="xs:integer" select="'one'"/>${VALUE_OF_P}`;
    expect(errorOf(() => transform(declarations))).toMatchObject({
      code: 'XTTE0590',
      description: 'The value of $p must be xs:integer, but was given a value of type xs:string',
      location: { line: 4 },
      attribute: 'as',
    });
    expect(transform(declarations, '<doc/>', {}, { staticParameters: { p: 1 } })).toBe('1');
    expect(compileCodeOf('<xsl:param name="p" static="yes" as="xs:integer" select="()"/>')).toBe('XTTE0590');
  });

  it('are the empty sequence when given no value, with no select and a type that takes it', () => {
    const declarations = `<xsl:param name="p" static="yes" as="xs:integer?"/><xsl:template match="/"><xsl:value-of select="empty($p)"/></xsl:template>`;
    expect(transform(declarations)).toBe('true');
  });

  it('convert the value their select gives to their type', () => {
    const declarations = `<xsl:param name="p" static="yes" as="xs:double" select="1"/>
      <xsl:template match="/"><xsl:value-of select="$p instance of xs:double"/></xsl:template>`;
    expect(transform(declarations)).toBe('true');
  });

  it('convert a value given to their type, raising XTTE0590 when it cannot be', () => {
    const declarations = `<xsl:param name="p" static="yes" as="xs:string"/>${VALUE_OF_P}`;
    expect(transform(declarations, '<doc/>', {}, { staticParameters: { p: 'given' } })).toBe('given');
    expect(
      codeOf(() =>
        transform(
          `<xsl:param name="p" static="yes" as="xs:date"/>${VALUE_OF_P}`,
          '<doc/>',
          {},
          { staticParameters: { p: 'x' } }
        )
      )
    ).toBe('XTTE0590');
  });
});

describe('forwards-compatible mode in static processing (XSLT §3.10)', () => {
  it('ignores a declaration XSLT 3.0 does not define before its use-when and shadow attributes are read', () => {
    const text = `<xsl:stylesheet version="4.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:output omit-xml-declaration="yes"/><xsl:future use-when="error()" _x="{$undeclared}"/>
      <xsl:template match="/">ok</xsl:template></xsl:stylesheet>`;
    expect(new XsltCompiler().compile(text).transform(parse('<doc/>'))).toBe('ok');
  });

  it("reads an attribute named with two underscores as a shadow attribute (XSLT §3.13.2, exemplar's choice)", () => {
    const text = `<xsl:stylesheet version="4.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:template match="/" __x="{$undeclared}">ok</xsl:template></xsl:stylesheet>`;
    expect(codeOf(() => new XsltCompiler().compile(text))).toBe('XPST0008');
  });
});

describe('conditional element inclusion on other elements (XSLT §3.13.1)', () => {
  it('reads xsl:use-when on a literal result element', () => {
    expect(
      transform('<xsl:template match="/"><a xsl:use-when="false()"/><b xsl:use-when="true()"/></xsl:template>')
    ).toBe('<b/>');
  });

  it('keeps an outermost xsl:stylesheet that use-when leaves out, without its declarations', () => {
    const excluded = `<xsl:stylesheet version="3.0" use-when="false()" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:template match="/">left out</xsl:template></xsl:stylesheet>`;
    const uriResolver = createModuleResolver(excluded, `${BASE_URI}m.xsl`);
    const principal = stylesheet('<xsl:include href="m.xsl"/><xsl:template match="/">kept</xsl:template>');
    expect(new XsltCompiler({ resources: { uriResolver } }).compile(principal).transform(parse('<doc/>'))).toBe('kept');
  });
});

describe('static processing of embedded modules (XSLT §3.12)', () => {
  it('gives the module the base URI and in-scope namespaces its element has in the document around it', () => {
    const document = `<doc xmlns:p="urn:p" xmlns:xs="http://www.w3.org/2001/XMLSchema" xml:base="sub/">
      <xsl:stylesheet xml:id="s" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:template name="e"><xsl:value-of select="static-base-uri(), namespace-uri-from-QName(xs:QName('p:x'))"/></xsl:template>
      </xsl:stylesheet></doc>`;
    const uriResolver = createModuleResolver(document, `${BASE_URI}d.xml`);
    const principal = stylesheet(
      '<xsl:include href="d.xml#s"/><xsl:template match="/"><xsl:call-template name="e"/></xsl:template>'
    );
    const executable = new XsltCompiler({ resources: { uriResolver } }).compile(principal);
    expect(executable.transform(parse('<doc/>'))).toBe(`${BASE_URI}sub/ urn:p`);
  });

  it('gives a module embedded in a document read with no URI no static base URI', () => {
    const document = `<doc><xsl:stylesheet xml:id="s" version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:template name="e">[<xsl:value-of select="static-base-uri()"/>]</xsl:template></xsl:stylesheet></doc>`;
    const resolve = (): { text: string } => ({ text: document });
    const principal = stylesheet(
      '<xsl:include href="d.xml#s"/><xsl:template match="/"><xsl:call-template name="e"/></xsl:template>'
    );
    expect(
      new XsltCompiler({ resources: { uriResolver: { resolve } } }).compile(principal).transform(parse('<doc/>'))
    ).toBe('[]');
  });
});

describe('async static expressions (XSLT §9.7)', () => {
  it('are awaited by compileAsync, whose resolver may answer later', async () => {
    const uriResolver = toAsyncResolver(createModuleResolver('<d>found</d>', `${BASE_URI}d.xml`));
    const declarations = `<xsl:template match="/"><xsl:value-of select="'kept'" use-when="doc('d.xml') = 'found'"/></xsl:template>`;
    const principal = { text: stylesheet(declarations), systemId: `${BASE_URI}main.xsl` };
    const executable = await new XsltCompiler({ resources: { uriResolver } }).compileAsync(principal);
    expect(executable.transform(parse('<doc/>'))).toBe('kept');
  });
});
