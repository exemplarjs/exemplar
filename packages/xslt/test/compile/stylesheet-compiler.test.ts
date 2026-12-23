import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  HTML_ASCII_CASE_INSENSITIVE_COLLATION,
  codeOf,
  compileCodeOf,
  errorOf,
  lineOf,
  createModuleResolver,
  parse,
  createAnyURIResolverOptions,
  withAsyncResolver,
  rootTemplate,
  stylesheet,
  transform,
  transformAsync,
} from '../helpers/transform.ts';

/** A name in braces whose local part is not a name. */
const INVALID_EQNAME = 'Q{urn:x}not a name!';

describe('names written in braces (XSLT §5.1.1)', () => {
  it('raise XTSE0020 when the local part is not an NCName, whatever declares them', () => {
    const declarations = [
      `<xsl:template name="${INVALID_EQNAME}"/>`,
      `<xsl:variable name="${INVALID_EQNAME}" select="1"/>`,
      `<xsl:function name="${INVALID_EQNAME}"><xsl:sequence select="1"/></xsl:function>`,
      `<xsl:mode name="${INVALID_EQNAME}"/>`,
      `<xsl:key name="${INVALID_EQNAME}" match="a" use="."/>`,
      `<xsl:attribute-set name="${INVALID_EQNAME}"/>`,
      `<xsl:output name="${INVALID_EQNAME}"/>`,
      '<xsl:template name="Q{urn:x}p:local"/>',
    ];
    const codes = declarations.map((declaration) => compileCodeOf(declaration));
    expect(codes).toEqual(declarations.map(() => 'XTSE0020'));
  });
});

describe('name tests in an attribute (XSLT §5.1.1)', () => {
  it('raise XTSE0020 for *: followed by what is no NCName', () => {
    expect(compileCodeOf(rootTemplate('<xsl:try select="1"><xsl:catch errors="*:1"/></xsl:try>'))).toBe('XTSE0020');
  });

  it('raise XTSE0280 for a namespace wildcard whose prefix is not declared, naming the prefix', () => {
    const error = errorOf(() =>
      new XsltCompiler().compile(stylesheet(rootTemplate('<xsl:try select="1"><xsl:catch errors="zz:*"/></xsl:try>')))
    );
    expect(error?.code).toBe('XTSE0280');
    expect(error?.message).toContain('prefix zz');
  });
});

describe('attributes an instruction must have or may have (XSLT §2.14)', () => {
  it('raise XTSE0010 for a required attribute that is missing, also a name', () => {
    expect(compileCodeOf(rootTemplate('<xsl:copy-of/>'))).toBe('XTSE0010');
    expect(compileCodeOf(rootTemplate('<xsl:variable select="1"/>'))).toBe('XTSE0010');
  });

  it('raise XTSE0020 for a yes-or-no attribute that says neither, also outside the XSLT namespace', () => {
    expect(compileCodeOf(rootTemplate('<xsl:copy-of select="." copy-namespaces="maybe"/>'))).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:function name="f:g" exemplar:external="maybe"/>')).toBe('XTSE0020');
  });
});

describe('default-collation (XSLT §3.7.1)', () => {
  it('takes the first collation it lists that the processor has', () => {
    const body = `<xsl:value-of select="compare('a', 'A')"
      default-collation="urn:none ${HTML_ASCII_CASE_INSENSITIVE_COLLATION}"/>`;
    expect(transform(rootTemplate(body))).toBe('0');
  });

  it('raises XTSE0125 when it lists none the processor has', () => {
    expect(compileCodeOf(rootTemplate('<xsl:value-of select="1" default-collation="urn:none"/>'))).toBe('XTSE0125');
  });
});

describe('default-mode (XSLT §3.7.2)', () => {
  it('names the unnamed mode with #unnamed', () => {
    const declarations = `<xsl:template match="/" default-mode="#unnamed"><xsl:apply-templates select="doc"/></xsl:template>
      <xsl:template match="doc">unnamed</xsl:template>`;
    expect(transform(declarations)).toBe('unnamed');
  });
});

describe('calls of missing functions with XSLT 1.0 behavior (XSLT §3.9.1)', () => {
  it('raise XTDE1425 only when evaluated, for a function outside the standard namespace', () => {
    const unreached = '<xsl:if test="false()" version="1.0"><xsl:value-of select="f:missing()"/></xsl:if>ok';
    expect(transform(rootTemplate(unreached))).toBe('ok');
    expect(codeOf(() => transform(rootTemplate('<xsl:value-of version="1.0" select="f:missing()"/>')))).toBe(
      'XTDE1425'
    );
  });

  it('raise XPST0017 while compiling for a function in the standard namespace', () => {
    const body =
      '<xsl:value-of version="1.0" select="fn:missing()" xmlns:fn="http://www.w3.org/2005/xpath-functions"/>';
    expect(compileCodeOf(rootTemplate(body))).toBe('XPST0017');
  });
});

describe('variable references (XSLT §9.9)', () => {
  it('raise XPST0008 for a global variable read within its own declaration, or none of the name', () => {
    expect(compileCodeOf(`<xsl:variable name="v" select="$v"/>${rootTemplate('<xsl:value-of select="$v"/>')}`)).toBe(
      'XPST0008'
    );
    expect(compileCodeOf(rootTemplate('<xsl:value-of select="$none"/>'))).toBe('XPST0008');
  });
});

describe('static variables (XSLT §9.6)', () => {
  it('are read as their values, unless a global variable of the name that is not static has higher precedence', () => {
    const declarations = `<xsl:variable name="s" static="yes" select="1"/>${rootTemplate('<xsl:value-of select="$s + 1"/>')}`;
    expect(transform(declarations)).toBe('2');
    const uriResolver = createModuleResolver(
      stylesheet('<xsl:variable name="s" static="yes" select="1"/>'),
      `${BASE_URI}i.xsl`
    );
    const importing = stylesheet(
      `<xsl:import href="i.xsl"/><xsl:variable name="s" select="5"/>${rootTemplate('<xsl:value-of select="$s"/>')}`
    );
    expect(new XsltCompiler({ resources: { uriResolver } }).compile(importing).transform(parse('<doc/>'))).toBe('5');
  });
});

describe('static errors raised inside an expression', () => {
  it('keep the code XSLT gives them', () => {
    expect(compileCodeOf(`<xsl:template match="*[current-group()]"/>`)).toBe('XTSE1060');
  });

  it('are located in the module when it was read from chunks, which cannot be read again', () => {
    const declarations = rootTemplate('<xsl:value-of select="1 +"/>');
    const error = errorOf(() => new XsltCompiler().compile([new TextEncoder().encode(stylesheet(declarations))]));
    expect(error?.code).toBe('XPST0003');
    expect(error?.location?.line).toBe(lineOf(declarations, '1 +'));
  });
});

describe('dynamic errors raised in an inline function', () => {
  it('are located at the expression that calls it', () => {
    const error = errorOf(() => transform(rootTemplate('<xsl:value-of select="function($x) { $x idiv 0 }(1)"/>')));
    expect(error?.code).toBe('FOAR0001');
    expect(error?.message).toContain('of the select attribute');
  });
});

describe('sequence types needing a schema-aware processor (XSLT §27.2)', () => {
  it('raise XTSE1660 for a type only nodes a schema has typed match, also inside a document node test', () => {
    const types = ['element(*, xs:integer)?', 'document-node(element(*, xs:integer))?', 'attribute(*, xs:integer)?'];
    const codes = types.map((type) => compileCodeOf(rootTemplate(`<xsl:variable name="v" as="${type}" select="()"/>`)));
    expect(codes).toEqual(types.map(() => 'XTSE1660'));
    expect(compileCodeOf(rootTemplate('<xsl:variable name="v" as="element(*, xs:untyped)?" select="()"/>'))).toBe(
      undefined
    );
  });
});

describe('resources a pattern reads (XSLT §5.5)', () => {
  it('are fetched before an asynchronous run, as a pattern cannot be async', async () => {
    const declarations = `<xsl:template match="doc[doc('${BASE_URI}a.xml')/x]">matched</xsl:template>`;
    const options = withAsyncResolver(createAnyURIResolverOptions('<x/>'));
    expect(await transformAsync(declarations, '<doc/>', options)).toBe('matched');
  });
});

describe('code in xsl:fallback that never runs (XSLT §3.10)', () => {
  it("is compiled for its static errors without adding to the stylesheet's requirements", () => {
    const body =
      '<xsl:sequence select="1"><xsl:fallback><xsl:result-document href="x.xml"/></xsl:fallback></xsl:sequence>';
    expect(transform(rootTemplate(body))).toBe('1');
  });
});
