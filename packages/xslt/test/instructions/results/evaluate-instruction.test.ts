import { describe, expect, it } from 'vitest';
import {
  BASE_URI,
  codeOf,
  DEEP_EXPRESSION,
  rootTemplate,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

describe('xsl:evaluate (XSLT §10.4)', () => {
  it('binds the parameters of its xsl:with-param children and its with-params map, the map winning', () => {
    const content = `<xsl:evaluate xpath="'$a, $b'" with-params="map { xs:QName('b'): 3 }">
      <xsl:with-param name="a" select="1"/><xsl:with-param name="b" select="2"/></xsl:evaluate>`;
    expect(transform(rootTemplate(content))).toBe('1 3');
  });

  it('takes yes or no for schema-aware, XTSE0020 for another constant value, XTDE0030 for a computed one (XSLT §2.2)', () => {
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'1'" schema-aware="no"/>`))).toBe('1');
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'1'" schema-aware="{'1'}"/>`))).toBe('1');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" schema-aware="maybe"/>`)))).toBe('XTSE0020');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" schema-aware="{'maybe'}"/>`)))).toBe(
      'XTDE0030'
    );
  });

  it('raises XTTE3165 for a with-params map whose keys are not QNames', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" with-params="map { 'a': 1 }"/>`)))).toBe(
      'XTTE3165'
    );
  });

  it('raises XTTE3165 for with-params that is not a single map (XSLT §10.4)', () => {
    for (const withParams of ["'x'", '()', 'map {}, map {}'])
      expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" with-params="${withParams}"/>`)))).toBe(
        'XTTE3165'
      );
  });

  it('raises XPTY0004 for an xpath that is not one string, by the function conversion rules (XSLT §10.4)', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1', '2'"/>`)))).toBe('XPTY0004');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="()"/>`)))).toBe('XPTY0004');
  });

  it('evaluates with the context item given, or none (XSLT §10.4.2)', () => {
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'name(*), position(), last()'" context-item="/"/>`))).toBe(
      'doc 1 1'
    );
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'.'"/>`)))).toBe('XPDY0002');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'.'" context-item="1, 2"/>`)))).toBe('XTTE3210');
  });

  it('resolves names in the namespaces of its namespace-context, its default namespace for elements (XSLT §10.4.1)', () => {
    const source = '<doc xmlns="urn:d" xmlns:p="urn:p"><x>d</x><p:x>p</p:x></doc>';
    expect(
      transform(
        rootTemplate(`<xsl:evaluate xpath="'string-join((x, p:x))'" namespace-context="/*" context-item="/*"/>`),
        source
      )
    ).toBe('dp');
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'count(*)'" namespace-context="/" context-item="/"/>`))).toBe(
      '1'
    );
  });

  it('raises XTTE3170 for a namespace-context that is not one node', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" namespace-context="1"/>`)))).toBe('XTTE3170');
  });

  it('gives the expression the base URI its base-uri attribute gives', () => {
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'static-base-uri()'" base-uri="{'${BASE_URI}b/'}"/>`))).toBe(
      `${BASE_URI}b/`
    );
  });

  it('converts the result to the type its as attribute gives', () => {
    expect(transform(rootTemplate(`<xsl:evaluate xpath="'1'" as="xs:double"/>`))).toBe('1');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1'" as="xs:string"/>`)))).toBe('XPTY0004');
  });

  it('raises XTDE3160 for a static error of the expression, and keeps the code of any other error', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'1 +'"/>`)))).toBe('XTDE3160');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'current()'"/>`)))).toBe('XTDE3160');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'xs:integer(''a'')'"/>`)))).toBe('FORG0001');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'processing-instruction(''a b'')'"/>`)))).toBe(
      'XPTY0004'
    );
  });

  it('raises XTDE3160 for every static error of the expression, those with XQST codes too (XSLT §10.4, XPath §3.1.7)', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'function($a, $a) { 1 }'"/>`)))).toBe('XTDE3160');
    expect(codeOf(() => transform(rootTemplate(`<xsl:evaluate xpath="'Q{http://www.w3.org/2000/xmlns/}a'"/>`)))).toBe(
      'XTDE3160'
    );
  });

  it('passes on STACK_OVERFLOW from compiling a deeply nested expression, rather than XTDE3160', () => {
    const declarations = `<xsl:param name="deep" select="'${DEEP_EXPRESSION}'"/>
      <xsl:template match="/"><xsl:evaluate xpath="$deep"/></xsl:template>`;
    expect(codeOf(() => transform(declarations))).toBe('STACK_OVERFLOW');
  });

  it('awaits an async expression', async () => {
    expect(await transformWithPromises(rootTemplate(`<xsl:evaluate xpath="'w:wait(1)'" as="xs:integer"/>`))).toBe('1');
  });
});
