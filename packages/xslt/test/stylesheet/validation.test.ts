import { describe, expect, it } from 'vitest';
import { XsltCompiler, type XsltPackage } from '@/index';
import { codeOf, compileCodeOf, parse, rootTemplate, transform, xslPackage } from '../helpers/transform.ts';

/** A stylesheet of version 4.0, read in forwards-compatible mode, with some declarations. */
function laterVersion(declarations: string): string {
  return `<xsl:stylesheet version="4.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
    <xsl:output omit-xml-declaration="yes"/>${declarations}</xsl:stylesheet>`;
}

/** The error compiling a stylesheet of version 4.0 raises; undefined when it compiles. */
function laterVersionCode(declarations: string): unknown {
  return codeOf(() => new XsltCompiler().compile(laterVersion(declarations)));
}

describe('forwards-compatible mode (XSLT §3.10)', () => {
  it('ignores elements and attributes XSLT 3.0 does not define', () => {
    const declarations = `<xsl:future-declaration/>
      <xsl:template match="/" future="yes"><xsl:future-instruction><xsl:fallback>fell back</xsl:fallback></xsl:future-instruction></xsl:template>`;
    expect(new XsltCompiler().compile(laterVersion(declarations)).transform(parse('<doc/>'))).toBe('fell back');
  });

  it('ignores an attribute of xsl:output that XSLT 3.0 defines only for other elements', () => {
    expect(laterVersionCode('<xsl:output phase="x" order="y"/>')).toBeUndefined();
  });

  it('ignores an element XSLT 3.0 defines where it does not allow it', () => {
    const declarations = `<xsl:value-of select="$undeclared"/><xsl:transform><xsl:variable name="x" banana="custard"/></xsl:transform>
      <xsl:template match="/">ok</xsl:template>`;
    expect(new XsltCompiler().compile(laterVersion(declarations)).transform(parse('<doc/>'))).toBe('ok');
  });

  it('still checks the elements XSLT 3.0 defines', () => {
    expect(laterVersionCode('<xsl:template>no match or name</xsl:template>')).toBe('XTSE0500');
    expect(laterVersionCode('<xsl:template name="t"><xsl:param name="p"/><xsl:param name="p"/></xsl:template>')).toBe(
      'XTSE0580'
    );
    expect(laterVersionCode('<xsl:template match="/" priority="high"/>')).toBe('XTSE0530');
    expect(laterVersionCode('text<xsl:template match="/"/>')).toBe('XTSE0120');
  });

  it.each([
    '<xsl:choose><xsl:when test="false()">w</xsl:when><xsl:future>x</xsl:future></xsl:choose>',
    '<xsl:apply-templates><xsl:future/></xsl:apply-templates>',
    `<xsl:merge><xsl:merge-source select="()"><xsl:merge-key select="."/></xsl:merge-source><xsl:future/><xsl:merge-action/></xsl:merge>`,
  ])(
    'raises XTSE0010 for an element XSLT 3.0 does not define in one that takes no sequence constructor: %s',
    (body) => {
      expect(laterVersionCode(rootTemplate(body))).toBe('XTSE0010');
    }
  );
});

describe("static errors in an element's attributes and content", () => {
  it('raises XTSE1430 and XTSE0809 for #default and #all where they are not allowed', () => {
    expect(compileCodeOf('<xsl:template match="/" extension-element-prefixes="#default"/>')).toBe('XTSE1430');
    expect(compileCodeOf('<xsl:template match="/" extension-element-prefixes="#all"/>')).toBe('XTSE1430');
    expect(bodyCode('<out xsl:extension-element-prefixes="#all"/>')).toBe('XTSE1430');
    expect(compileCodeOf('<xsl:template match="/" exclude-result-prefixes="#default"/>')).toBe('XTSE0809');
    expect(compileCodeOf('<xsl:template match="/" extension-element-prefixes="#default" xmlns="urn:d"/>')).toBe(
      undefined
    );
  });

  it('raises XTSE0110 for a version that is not a decimal, on any element', () => {
    expect(compileCodeOf('<xsl:template match="/" version="three"/>')).toBe('XTSE0110');
    expect(bodyCode('<out xsl:version="three"/>')).toBe('XTSE0110');
    // xsl:result-document gives its serialization version as output-version.
    expect(bodyCode(`<xsl:result-document href="a.xml" version="{'1.0'}"/>`)).toBe('XTSE0110');
  });

  it('reads the version of xsl:output as the serialization version, not the XSLT version', () => {
    expect(compileCodeOf('<xsl:output method="xml" version="1.0-draft"/>')).toBe(undefined);
    // A version later than XSLT's does not let xsl:output have attributes XSLT does not define.
    expect(compileCodeOf('<xsl:output method="html" version="5.0" banana="yes"/>')).toBe('XTSE0090');
  });

  it('raises XTSE0080 for a name in a reserved namespace, the error namespace among them (§5.1.3)', () => {
    expect(compileCodeOf('<xsl:function name="xs:f"/>')).toBe('XTSE0080');
    expect(compileCodeOf('<xsl:function name="err:f"/>')).toBe('XTSE0080');
  });

  it('raises XTSE0010 for a static variable with no select', () => {
    expect(compileCodeOf('<xsl:variable name="v" static="yes"/>')).toBe('XTSE0010');
    expect(compileCodeOf('<xsl:param name="p" static="yes"/>')).toBe(undefined);
  });

  it("raises the errors for content beside a select after the element's other errors", () => {
    const parameter = '<xsl:param name="p" select="1">x</xsl:param>';
    expect(compileCodeOf(`<xsl:function name="f:f">${parameter}</xsl:function>`)).toBe('XTSE0760');
  });

  it('raises XTSE0010 for a static parameter with content (§9.6), but XTSE0620 beside a select', () => {
    expect(compileCodeOf('<xsl:param name="p" static="yes">x</xsl:param>')).toBe('XTSE0010');
    expect(compileCodeOf('<xsl:param name="p" static="yes" select="1">x</xsl:param>')).toBe('XTSE0620');
  });

  it('raises XTSE0020 for a value an attribute cannot have where it is written', () => {
    expect(compileCodeOf('<xsl:function name="f:f" visibility="hidden"/>')).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:global-context-item use="sometimes"/>')).toBe('XTSE0020');
    expect(bodyCode('<out xsl:expand-text="maybe"/>')).toBe('XTSE0020');
    expect(bodyCode('<out xsl:validation="sometimes"/>')).toBe('XTSE0020');
  });

  it('reads only XML whitespace as whitespace: a no-break space is text, and part of a value (XSLT §4.3)', () => {
    expect(compileCodeOf('\u00A0<xsl:template match="/"/>')).toBe('XTSE0120');
    expect(compileCodeOf('<xsl:function name="f:f" visibility="\u00A0public"/>')).toBe('XTSE0020');
  });

  it('raises XTSE0020 for a tunnel parameter of xsl:iterate, xsl:next-iteration or xsl:evaluate', () => {
    expect(bodyCode('<xsl:iterate select="1"><xsl:param name="p" select="0" tunnel="yes"/></xsl:iterate>')).toBe(
      'XTSE0020'
    );
    const nextIteration = `<xsl:iterate select="1, 2"><xsl:param name="p" select="0"/>
      <xsl:next-iteration><xsl:with-param name="p" select="1" tunnel="yes"/></xsl:next-iteration></xsl:iterate>`;
    expect(bodyCode(nextIteration)).toBe('XTSE0020');
    expect(
      bodyCode(`<xsl:evaluate xpath="'1'"><xsl:with-param name="p" select="1" tunnel="yes"/></xsl:evaluate>`)
    ).toBe('XTSE0020');
  });
});

describe('an abstract component', () => {
  /** The code of the error compiling a library package with some declarations raises; undefined when it compiles. */
  const libraryCode = (declarations: string, packages: readonly XsltPackage[] = []): unknown =>
    codeOf(() =>
      new XsltCompiler({ packages }).compilePackage(
        `<xsl:package version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform" xmlns:f="urn:f">${declarations}</xsl:package>`
      )
    );

  it('may declare parameters, a context item or xsl:fallback', () => {
    const parameters = '<xsl:context-item use="optional"/><xsl:param name="p"/>';
    expect(libraryCode(`<xsl:template name="t" visibility="abstract">${parameters}</xsl:template>`)).toBe(undefined);
    expect(libraryCode('<xsl:function name="f:f" visibility="abstract"><xsl:param name="p"/></xsl:function>')).toBe(
      undefined
    );
    expect(libraryCode('<xsl:variable name="v" visibility="abstract"/>')).toBe(undefined);
    expect(libraryCode('<xsl:attribute-set name="s" visibility="abstract"><xsl:fallback/></xsl:attribute-set>')).toBe(
      undefined
    );
  });

  it('may be exposed or accepted by an element that holds xsl:fallback', () => {
    const expose = '<xsl:expose component="template" names="t" visibility="abstract"><xsl:fallback/></xsl:expose>';
    expect(libraryCode(`${expose}<xsl:template name="t" visibility="abstract"/>`)).toBe(undefined);
    const accept = '<xsl:accept component="template" names="t" visibility="abstract"><xsl:fallback/></xsl:accept>';
    const library = new XsltCompiler().compilePackage(xslPackage('<xsl:template name="t" visibility="abstract"/>'));
    expect(libraryCode(`<xsl:use-package name="urn:lib">${accept}</xsl:use-package>`, [library])).toBe(undefined);
  });

  it('is never a mode', () => {
    expect(compileCodeOf('<xsl:mode name="m" visibility="abstract"><xsl:fallback/></xsl:mode>')).toBe('XTSE0020');
  });

  it('raises XTSE0010 when it has content, a select, a match or use-attribute-sets', () => {
    for (const declaration of [
      '<xsl:template name="t" visibility="abstract">x</xsl:template>',
      '<xsl:template name="t" match="a" visibility="abstract"/>',
      '<xsl:function name="f:f" visibility="abstract"><xsl:sequence select="1"/></xsl:function>',
      '<xsl:variable name="v" visibility="abstract" select="1"/>',
      '<xsl:variable name="v" visibility="abstract">1</xsl:variable>',
      '<xsl:attribute-set name="s" visibility="abstract"><xsl:attribute name="a"/></xsl:attribute-set>',
      '<xsl:attribute-set name="s" visibility="abstract" use-attribute-sets="t"/><xsl:attribute-set name="t"/>',
    ])
      expect(libraryCode(declaration), declaration).toBe('XTSE0010');
  });
});

/** The error compiling a template rule whose body is `body` raises; undefined when it compiles. */
function bodyCode(body: string): unknown {
  return compileCodeOf(rootTemplate(body));
}

/** The error compiling a package with some attributes and declarations raises; undefined when it compiles. */
function packageCode(attributes: string, declarations = ''): unknown {
  const text = `<xsl:package ${attributes} xmlns:xsl="http://www.w3.org/1999/XSL/Transform">${declarations}</xsl:package>`;
  return codeOf(() => new XsltCompiler().compilePackage(text));
}

describe('schema-aware constructs, which this processor does not support (XSLT §3.15, §27.2)', () => {
  it('raise XTSE1650 for xsl:import-schema', () => {
    expect(compileCodeOf('<xsl:import-schema namespace="urn:s"/>')).toBe('XTSE1650');
  });

  it('raise XTSE1660 for a type attribute, or strict validation on an XSLT or a literal result element', () => {
    expect(bodyCode('<xsl:element name="e" type="xs:string"/>')).toBe('XTSE1660');
    expect(bodyCode('<xsl:element name="e" validation="lax"/>')).toBe(undefined);
    expect(bodyCode('<out xsl:type="xs:string"/>')).toBe('XTSE1660');
    expect(bodyCode('<out xsl:validation=" strict "/>')).toBe('XTSE1660');
  });
});

describe('the attributes of a literal result element in the XSLT namespace (XSLT §11.1)', () => {
  it('raise XTSE0805 for one XSLT does not define, which forwards-compatible mode passes over', () => {
    expect(bodyCode('<out a="1" xsl:future="1"/>')).toBe('XTSE0805');
    expect(bodyCode('<out xsl:version="4.0" xsl:future="1"/>')).toBe(undefined);
  });
});

describe('prefixes named as extension namespaces (XSLT §24.2.1)', () => {
  it('raise XTSE0085 for a reserved namespace, the XML namespace among them', () => {
    expect(compileCodeOf('<xsl:template match="/" extension-element-prefixes="xsl"/>')).toBe('XTSE0085');
    expect(compileCodeOf('<xsl:template match="/" extension-element-prefixes="xml"/>')).toBe('XTSE0085');
  });
});

describe('names in reserved namespaces (XSLT §5.1.3)', () => {
  it('allow xsl:initial-template as the name of a template alone', () => {
    expect(compileCodeOf('<xsl:template name="xsl:initial-template">x</xsl:template>')).toBe(undefined);
    expect(compileCodeOf('<xsl:function name="xsl:initial-template"/>')).toBe('XTSE0080');
  });
});

describe('user-defined data elements (XSLT §3.7.3)', () => {
  it('are not checked, nor is what they hold', () => {
    expect(compileCodeOf('<f:data xsl:bogus="1"><xsl:bogus/></f:data><xsl:template match="/"/>')).toBe(undefined);
  });
});

describe('forwards-compatible mode on a literal result element (XSLT §3.10)', () => {
  it('passes over an XSLT instruction it holds that XSLT 3.0 does not allow there, running its fallback', () => {
    const body =
      '<out xsl:version="4.0"><xsl:when test="true()"><xsl:fallback>fell back</xsl:fallback></xsl:when></out>';
    expect(transform(rootTemplate(body))).toBe('<out>fell back</out>');
  });
});

describe('the content of XSLT elements (XSLT §3.4, XTSE0010)', () => {
  it('raises XTSE0010 for an element XSLT does not define at the top level, outside forwards-compatible mode', () => {
    expect(compileCodeOf('<xsl:future/>')).toBe('XTSE0010');
  });

  it('raises XTSE0010 for an instruction at the top level', () => {
    expect(compileCodeOf('<xsl:value-of select="1"/>')).toBe('XTSE0010');
  });

  it('raises XTSE0010 for text where only elements may stand, and for an instruction a literal result element cannot hold', () => {
    expect(bodyCode('<xsl:choose><xsl:when test="true()"/>text</xsl:choose>')).toBe('XTSE0010');
    expect(bodyCode('<out><xsl:when test="true()"/></out>')).toBe('XTSE0010');
  });

  it('raises XTSE0010 for an xsl:param and an xsl:with-param of one name, and XTSE0670 for two xsl:with-param', () => {
    const parameters = '<xsl:param name="p"/><xsl:with-param name="p" select="1"/>';
    expect(compileCodeOf(rootTemplate(`<xsl:call-template name="t">${parameters}</xsl:call-template>`))).toBe(
      'XTSE0010'
    );
    const duplicates = '<xsl:with-param name="p" select="1"/>'.repeat(2);
    expect(compileCodeOf(rootTemplate(`<xsl:call-template name="t">${duplicates}</xsl:call-template>`))).toBe(
      'XTSE0670'
    );
  });

  it('raises XTSE0010 for an xsl:with-param that has no name', () => {
    const parameter = '<xsl:with-param select="1"/>';
    expect(compileCodeOf(rootTemplate(`<xsl:call-template name="t">${parameter}</xsl:call-template>`))).toBe(
      'XTSE0010'
    );
  });

  it('raises XTSE0260 for whitespace xml:space keeps in an element that must be empty (XSLT §4.3)', () => {
    expect(bodyCode('<xsl:copy-of select="." xml:space="preserve"> </xsl:copy-of>')).toBe('XTSE0260');
  });

  it('raises XTSE0170 for xsl:include below the top level', () => {
    expect(bodyCode('<xsl:include href="m.xsl"/>')).toBe('XTSE0170');
  });

  it("raises an element's own error for content beside its select, where xsl:fallback may stand for some", () => {
    expect(bodyCode('<xsl:value-of select="1">x</xsl:value-of>')).toBe('XTSE0870');
    expect(bodyCode('<xsl:sequence select="1"><xsl:fallback/></xsl:sequence>')).toBe(undefined);
  });

  it("compiles an xsl:namespace with neither a select attribute nor content, raising XTDE0930 as it runs (XSLT §11.7, exemplar's choice)", () => {
    expect(codeOf(() => transform('<xsl:template match="/"><out><xsl:namespace name="p"/></out></xsl:template>'))).toBe(
      'XTDE0930'
    );
  });
});

describe('xsl:on-empty (XSLT §8.4.2)', () => {
  it('may be followed only by xsl:fallback, and raises XTSE0010 when another instruction follows it', () => {
    expect(bodyCode('x<xsl:on-empty select="1"/><xsl:fallback/>')).toBe(undefined);
    expect(bodyCode('x<xsl:on-empty select="1"/><xsl:variable name="v"/>')).toBe('XTSE0010');
  });
});

describe('the stylesheet element (XSLT §3.7)', () => {
  it('raises XTSE0010 for an xsl:transform that is not the outermost element', () => {
    expect(compileCodeOf('<xsl:transform version="3.0"/>')).toBe('XTSE0010');
  });

  it('raises XTSE0130 for an element in no namespace at the top level', () => {
    expect(compileCodeOf('<data/>')).toBe('XTSE0130');
  });
});

describe('packages (XSLT §3.5)', () => {
  it('raises XTSE0020 for a package-version that is no version, which may have whitespace around it', () => {
    expect(packageCode('version="3.0" package-version="one"')).toBe('XTSE0020');
    expect(packageCode('version="3.0" package-version=" 1.0 "')).toBe(undefined);
  });

  it('raises XTSE0020 for an xsl:use-package package-version that is no range of versions', () => {
    expect(compileCodeOf('<xsl:use-package name="urn:p" package-version="not a range"/>')).toBe('XTSE0020');
    // A range passes, and the package is then looked for and not found.
    expect(compileCodeOf('<xsl:use-package name="urn:p" package-version="1.0 to 2.0"/>')).toBe('XTSE3000');
  });

  it('raises XTSE0010 for an xsl:package with no version attribute, which it requires', () => {
    expect(packageCode('name="urn:p"')).toBe('XTSE0010');
  });
});

describe('modes (XSLT §6.6.1)', () => {
  it('raises XTSE0020 for an unnamed mode that is not private', () => {
    expect(compileCodeOf('<xsl:mode visibility="public"/>')).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:mode visibility=" private "/>')).toBe(undefined);
    expect(compileCodeOf('<xsl:mode name="m" visibility="public"/>')).toBe(undefined);
  });
});

describe('parameters (XSLT §9.2, §10.1.3)', () => {
  it('may be tunnel parameters of a template', () => {
    expect(compileCodeOf('<xsl:template name="t"><xsl:param name="p" tunnel="yes"/></xsl:template>')).toBe(undefined);
  });

  it('raises XTSE0010 for a required parameter with a default value (XSLT §9.2.2)', () => {
    expect(
      compileCodeOf('<xsl:template name="t"><xsl:param name="p" required="yes">x</xsl:param></xsl:template>')
    ).toBe('XTSE0010');
  });

  it('raises XTSE0020 for a function parameter that says it is not required', () => {
    expect(compileCodeOf('<xsl:function name="f:f"><xsl:param name="p" required="no"/></xsl:function>')).toBe(
      'XTSE0020'
    );
    expect(compileCodeOf('<xsl:function name="f:f"><xsl:param name="p" required="true"/></xsl:function>')).toBe(
      undefined
    );
  });

  it('raises XTSE0020 for an xsl:iterate parameter that says it is required, as only no is permitted (XSLT §9.2.2)', () => {
    expect(bodyCode('<xsl:iterate select="1"><xsl:param name="p" required="yes"/></xsl:iterate>')).toBe('XTSE0020');
  });
});

describe('variables (XSLT §9.1, §9.6)', () => {
  it('raise XTSE0020 for a static variable that is local, or not private', () => {
    expect(bodyCode('<xsl:variable name="v" static="yes" select="1"/>')).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:variable name="v" static="yes" select="1" visibility="public"/>')).toBe('XTSE0020');
  });

  it('raise XTSE0090 for a visibility on a local variable, which only a global one may have', () => {
    expect(bodyCode('<xsl:variable name="v" visibility="private" select="1"/>')).toBe('XTSE0090');
  });
});

describe('overriding extension functions (XSLT §10.3.4)', () => {
  it('raises XTSE0020 when override and override-extension-function say different things', () => {
    const differing = '<xsl:function name="f:f" override="yes" override-extension-function="no"/>';
    expect(compileCodeOf(differing)).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:function name="f:f" override=" yes" override-extension-function="true "/>')).toBe(
      undefined
    );
  });
});

describe('templates (XSLT §6.1)', () => {
  it('raises XTSE0500 for a priority or mode on a template with no match, and a visibility on one with no name', () => {
    expect(compileCodeOf('<xsl:template name="t" priority="1"/>')).toBe('XTSE0500');
    expect(compileCodeOf('<xsl:template name="t" mode="m"/>')).toBe('XTSE0500');
    expect(compileCodeOf('<xsl:template match="a" visibility="public"/>')).toBe('XTSE0500');
  });
});

describe('the context item of a template (XSLT §10.1.1)', () => {
  it('raises XTSE0020 for use="absent" on a template rule with no name', () => {
    expect(compileCodeOf('<xsl:template match="a"><xsl:context-item use=" absent "/></xsl:template>')).toBe('XTSE0020');
    expect(compileCodeOf('<xsl:template name="t"><xsl:context-item use="absent"/></xsl:template>')).toBe(undefined);
  });

  it('raises XTSE0020 for a type with an occurrence indicator', () => {
    expect(compileCodeOf('<xsl:template name="t"><xsl:context-item as="item()?"/></xsl:template>')).toBe('XTSE0020');
  });
});
