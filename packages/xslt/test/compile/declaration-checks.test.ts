import { describe, expect, it } from 'vitest';
import { XsltCompiler, type XsltException } from '@/index';
import {
  BASE_URI,
  codeOf,
  compileCodeOf,
  errorOf,
  LIBRARY_ATTRIBUTES,
  createModuleResolver,
  packageCodeOf,
  stylesheet,
  transformModules,
  UNDECLARED_MODES_LIBRARY_ATTRIBUTES,
  XSL_NAMESPACE_DECLARATION,
  xslPackage,
} from '../helpers/transform.ts';

describe('declarations that must agree (XSLT §3.5)', () => {
  it('do not compare the standard attributes, which say nothing of what is declared', () => {
    expect(
      compileCodeOf(`<xsl:output method="text" use-when="true()"/><xsl:output method="text" use-when="1 = 1"/>`)
    ).toBe(undefined);
    expect(
      compileCodeOf(`<xsl:mode name="m" exclude-result-prefixes="f"/><xsl:mode name="m" exclude-result-prefixes="xs"/>`)
    ).toBe(undefined);
  });

  it('compare the version of xsl:output, which is a serialization parameter there', () => {
    expect(compileCodeOf(`<xsl:output version="1.0"/><xsl:output version="1.1"/>`)).toBe('XTSE1560');
  });
});

describe('xsl:strip-space and xsl:preserve-space (XSLT §4.3)', () => {
  /** A declaration that strips `a`. */
  const STRIP_A = '<xsl:strip-space elements="a"/>';

  it('may disagree on a name at different precedences', () => {
    expect(codeImportingModule('<xsl:preserve-space elements="a"/>', STRIP_A)).toBe(undefined);
  });

  it('raise XTSE0270 for a name stripped and preserved at one precedence, though a higher one decides it', () => {
    expect(codeImportingModule(`${STRIP_A}<xsl:preserve-space elements="a"/>`, STRIP_A)).toBe('XTSE0270');
  });
});

describe('the visibility of an attribute set (XSLT §10.2.3)', () => {
  const set = (visibility: string) => `<xsl:attribute-set name="s" ${visibility}/>`;
  const publicSet = set('visibility="public"');
  const privateSet = set('visibility="private"');

  it('may be the same on every declaration, or on none', () => {
    expect(compileCodeOf(publicSet + publicSet)).toBe(undefined);
    expect(compileCodeOf(set('') + set(''))).toBe(undefined);
  });

  it('raises XTSE0010 where declarations differ, or only some give one, at any precedence', () => {
    expect(compileCodeOf(publicSet + privateSet)).toBe('XTSE0010');
    expect(compileCodeOf(publicSet + set(''))).toBe('XTSE0010');
    const uriResolver = createModuleResolver(stylesheet(privateSet), `${BASE_URI}imported.xsl`);
    const importing = stylesheet(`<xsl:import href="imported.xsl"/>${publicSet}`);
    expect(codeOf(() => new XsltCompiler({ resources: { uriResolver } }).compile(importing))).toBe('XTSE0010');
  });
});

/** The XSLT namespace declaration and the prefix `f`, which a module needs to declare nothing else. */
const MODULE_NAMESPACES = `${XSL_NAMESPACE_DECLARATION} xmlns:f="urn:f"`;

/** The error compiling a stylesheet raises whose principal module is `main` and every other `module`. */
function errorWithModule(main: string, module: string): XsltException | undefined {
  const uriResolver = createModuleResolver(module, `${BASE_URI}module.xsl`);
  return errorOf(() =>
    new XsltCompiler({ resources: { uriResolver } }).compile({ text: main, systemId: `${BASE_URI}main.xsl` })
  );
}

/** The code of the error compiling a stylesheet raises whose principal module is `main` and every other `module`. */
function codeWithModule(main: string, module: string): unknown {
  return errorWithModule(main, module)?.code;
}

/** The error raised by a stylesheet of `declarations` that imports a module of `imported`. */
function errorImportingModule(imported: string, declarations: string): XsltException | undefined {
  const modules = { 'main.xsl': `<xsl:import href="module.xsl"/>${declarations}`, 'module.xsl': imported };
  return errorOf(() => transformModules('main.xsl', modules));
}

/** The code of the error raised by a stylesheet of `declarations` that imports a module of `imported`. */
function codeImportingModule(imported: string, declarations: string): unknown {
  return errorImportingModule(imported, declarations)?.code;
}

describe('declarations of one name at one import precedence (XSLT §9.5, §10.1, §10.3, §18.2.1, §26.1)', () => {
  /** An accumulator `a` with one rule. */
  const ACCUMULATOR =
    '<xsl:accumulator name="a" initial-value="0"><xsl:accumulator-rule match="x" select="1"/></xsl:accumulator>';

  it.each([
    ['XTSE0660', 'named templates', '<xsl:template name="t"/>'],
    ['XTSE0630', 'global variables', '<xsl:variable name="v"/>'],
    ['XTSE0770', 'functions of one arity', '<xsl:function name="f:g"/>'],
    ['XTSE3350', 'accumulators', ACCUMULATOR],
    ['XTSE1580', 'character maps', '<xsl:character-map name="m"/>'],
  ])('raise %s for two %s, unless a higher precedence declares the name', (code, _, declaration) => {
    expect(compileCodeOf(declaration + declaration)).toBe(code);
    expect(codeImportingModule(declaration + declaration, declaration)).toBe(undefined);
  });

  it('share one name between a variable and a parameter, and tell functions apart by arity', () => {
    expect(compileCodeOf('<xsl:variable name="v"/><xsl:param name="v"/>')).toBe('XTSE0630');
    expect(
      compileCodeOf('<xsl:function name="f:g"/><xsl:function name="f:g"><xsl:param name="x"/></xsl:function>')
    ).toBe(undefined);
  });
});

describe('the attributes of declarations that must agree (XSLT §5.4, §6.6.1, §26)', () => {
  it('raise the error of each kind for two values of one attribute at one precedence', () => {
    expect(compileCodeOf('<xsl:mode on-no-match="fail"/><xsl:mode on-no-match="deep-skip"/>')).toBe('XTSE0545');
    expect(compileCodeOf('<xsl:decimal-format NaN="a"/><xsl:decimal-format NaN="b"/>')).toBe('XTSE1290');
  });

  it('take yes, true and 1 as one value, and a list of accumulators in any order', () => {
    const accumulators = ['a', 'b'].map(
      (name) =>
        `<xsl:accumulator name="${name}" initial-value="0"><xsl:accumulator-rule match="x" select="1"/></xsl:accumulator>`
    );
    expect(compileCodeOf('<xsl:mode warning-on-no-match="yes"/><xsl:mode warning-on-no-match="true"/>')).toBe(
      undefined
    );
    const modes = '<xsl:mode use-accumulators="a b"/><xsl:mode use-accumulators=" b a"/>';
    expect(compileCodeOf(accumulators.join('') + modes)).toBe(undefined);
  });

  it('raises XTSE1290 for two grouping separators that differ only as different whitespace characters', () => {
    expect(
      compileCodeOf('<xsl:decimal-format grouping-separator=" "/><xsl:decimal-format grouping-separator="&#9;"/>')
    ).toBe('XTSE1290');
  });

  it('raises XTSE1290 for infinity strings "1" and "true", which are different strings', () => {
    expect(compileCodeOf('<xsl:decimal-format infinity="1"/><xsl:decimal-format infinity="true"/>')).toBe('XTSE1290');
  });

  it('raises XTSE1560 for item separators of a space and of nothing (XSLT §26)', () => {
    expect(compileCodeOf('<xsl:output item-separator=" "/><xsl:output item-separator=""/>')).toBe('XTSE1560');
  });

  it('raises XTSE1560 for a system identifier of "undefined" and none', () => {
    expect(compileCodeOf('<xsl:output doctype-system="undefined"/><xsl:output doctype-system=""/>')).toBe('XTSE1560');
  });

  it('raises XTSE1560 for different values of standalone, valid or not', () => {
    expect(compileCodeOf('<xsl:output standalone="maybe"/><xsl:output standalone="no"/>')).toBe('XTSE1560');
  });
});

describe('use-accumulators on xsl:mode (XSLT §18.2.2)', () => {
  it('raises XTSE3300 for a token that is not a name', () => {
    expect(compileCodeOf('<xsl:mode use-accumulators="1a"/>')).toBe('XTSE3300');
  });
});

describe('declared modes in a package (XSLT §3.5.4.1)', () => {
  it('raise XTSE3085 for a mode a template rule or xsl:apply-templates names that no xsl:mode declares', () => {
    expect(packageCodeOf('<xsl:mode/><xsl:template match="a" mode="f:m"/>')).toBe('XTSE3085');
    expect(packageCodeOf('<xsl:mode/><xsl:template match="a"><xsl:apply-templates mode="f:m"/></xsl:template>')).toBe(
      'XTSE3085'
    );
    expect(
      packageCodeOf('<xsl:mode name="f:m"/><xsl:template match="a" mode="f:m"/><xsl:template match="b" mode="#all"/>')
    ).toBe(undefined);
  });

  it('raise XTSE3085 for an undeclared default mode of the package, unless declared-modes is no', () => {
    const attributes = `${LIBRARY_ATTRIBUTES} default-mode="f:m"`;
    expect(packageCodeOf('', attributes)).toBe('XTSE3085');
    expect(packageCodeOf('', `${attributes} declared-modes="no"`)).toBe(undefined);
    expect(packageCodeOf('<xsl:mode name="f:m"/>', attributes)).toBe(undefined);
  });

  it('raises XTSE3085 for a template rule in the unnamed mode, which no xsl:mode declares, in any package', () => {
    const declarations = '<xsl:variable name="s" static="yes" select="1"/><xsl:template match="a"/>';
    expect(packageCodeOf(declarations)).toBe('XTSE3085');
    expect(codeOf(() => new XsltCompiler().compilePackage(xslPackage('<xsl:template match="a"/>')))).toBe('XTSE3085');
  });

  it('raises XTSE3085 for a default-mode attribute inside the package that names an undeclared mode', () => {
    const declarations = '<xsl:mode/><xsl:template name="t" default-mode="f:undeclared"/>';
    expect(packageCodeOf(declarations)).toBe('XTSE3085');
  });
});

describe('type annotations stripped or preserved (XSLT §4.4.1)', () => {
  /** A module that strips type annotations, with the declarations given. */
  const strippingModule = (declarations: string) =>
    `<xsl:stylesheet version="3.0" input-type-annotations="strip" ${MODULE_NAMESPACES}>${declarations}</xsl:stylesheet>`;

  /** A principal module that preserves type annotations and includes `module.xsl`. */
  const main = stylesheet('<xsl:include href="module.xsl"/>').replace(
    '<xsl:stylesheet',
    '<xsl:stylesheet input-type-annotations="preserve"'
  );

  it('raise XTSE0265 for one module that strips and another that preserves, at the module that differs', () => {
    const error = errorWithModule(main, strippingModule('<xsl:variable name="v"/>'));
    expect([error?.code, error?.location?.systemId, error?.attribute]).toEqual([
      'XTSE0265',
      `${BASE_URI}module.xsl`,
      'input-type-annotations',
    ]);
  });

  it('raises XTSE0265 for a module that strips and declares nothing, beside one that preserves', () => {
    expect(codeWithModule(main, strippingModule(''))).toBe('XTSE0265');
  });

  it("raises no XTSE0265 for a module that strips in a package that does not say strip (exemplar's choice)", () => {
    expect(
      codeWithModule(xslPackage('<xsl:include href="module.xsl"/>'), strippingModule('<xsl:variable name="v"/>'))
    ).toBe(undefined);
  });
});

describe('the global context item (XSLT §3.5.6)', () => {
  it('raises XTSE3087 for two declarations in one module, or two modules that disagree', () => {
    expect(compileCodeOf('<xsl:global-context-item/><xsl:global-context-item/>')).toBe('XTSE3087');
    expect(codeImportingModule('<xsl:global-context-item use="required"/>', '<xsl:global-context-item/>')).toBe(
      'XTSE3087'
    );
  });

  it('raises the error of an invalid type before that of declarations that disagree', () => {
    const declarations =
      '<xsl:global-context-item use="optional"/><xsl:global-context-item use="required" as="bogus("/>';
    expect(compileCodeOf(declarations)).toBe('XPST0003');
  });

  it('takes two declarations that differ only lexically as the same', () => {
    const imported = '<xsl:global-context-item use=" required" as="node( )"/>';
    expect(codeImportingModule(imported, '<xsl:global-context-item as="node()" use="required"/>')).toBe(undefined);
  });

  it('raises XTTE0590 in a package another uses, for a global context item it requires and is never given', () => {
    const library = new XsltCompiler().compilePackage(
      xslPackage(
        '<xsl:global-context-item use="required"/><xsl:variable name="f:v" visibility="public" select="1"/>',
        UNDECLARED_MODES_LIBRARY_ATTRIBUTES
      )
    );
    const usingStylesheet = stylesheet(
      '<xsl:use-package name="urn:lib"/><xsl:template match="/"><xsl:value-of select="$f:v"/></xsl:template>'
    );
    expect(codeOf(() => new XsltCompiler({ packages: [library] }).compile(usingStylesheet))).toBe('XTTE0590');
  });

  it('raises XTSE3089 for a type on a global context item that is absent, and XTSE3088 on a template context item', () => {
    expect(compileCodeOf('<xsl:global-context-item use="absent" as="node()"/>')).toBe('XTSE3089');
    expect(compileCodeOf('<xsl:template name="t"><xsl:context-item use="absent" as="node()"/></xsl:template>')).toBe(
      'XTSE3088'
    );
  });
});

describe('character maps (XSLT §26.1)', () => {
  it('raise XTSE1590 for a name no map has, and XTSE1600 for a map that uses itself through another', () => {
    expect(compileCodeOf('<xsl:output use-character-maps="m"/>')).toBe('XTSE1590');
    const cycle =
      '<xsl:character-map name="a" use-character-maps="b"/><xsl:character-map name="b" use-character-maps="a"/>';
    expect(compileCodeOf(cycle)).toBe('XTSE1600');
  });

  it('raises XTSE1590 for a name no map has in a map a higher precedence replaces, at that map', () => {
    const error = errorImportingModule(
      '<xsl:character-map name="m" use-character-maps="none"/>',
      '<xsl:character-map name="m"/>'
    );
    expect([error?.code, error?.location?.systemId, error?.attribute]).toEqual([
      'XTSE1590',
      `${BASE_URI}module.xsl`,
      'use-character-maps',
    ]);
  });
});

describe('decimal formats after their declarations are merged (XSLT §5.4)', () => {
  it('raise XTSE1295 for a zero digit of another value, and XTSE1300 for two properties of one character', () => {
    expect(compileCodeOf('<xsl:decimal-format zero-digit="a"/>')).toBe('XTSE1295');
    const code = codeImportingModule(
      '<xsl:decimal-format decimal-separator=","/>',
      '<xsl:decimal-format grouping-separator=","/>'
    );
    expect(code).toBe('XTSE1300');
  });
});

describe('namespace aliases (XSLT §11.1.4)', () => {
  /** A namespace alias of `f` to the namespace `result` names. */
  const alias = (result: string) => `<xsl:namespace-alias stylesheet-prefix="f" result-prefix="${result}"/>`;

  it('raise XTSE0810 for two at one precedence that give a namespace different aliases, unless a higher one decides', () => {
    expect(compileCodeOf(alias('xs') + alias('#default'))).toBe('XTSE0810');
    expect(codeImportingModule(alias('xs') + alias('#default'), alias('xs'))).toBe(undefined);
  });

  it('raise XTSE0812 for a prefix not declared, rather than taking it as no namespace', () => {
    expect(compileCodeOf(alias('none') + alias('#default'))).toBe('XTSE0812');
  });
});
