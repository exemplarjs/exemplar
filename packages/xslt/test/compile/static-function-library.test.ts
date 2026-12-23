import { describe, expect, it } from 'vitest';
import { compileCodeOf, compileErrorOf, rootTemplate, transform } from '../helpers/transform.ts';

/** A template that writes `yes` when the static expression `test` is true, as `use-when` decides. */
function useWhenTemplate(test: string): string {
  return rootTemplate(`<xsl:value-of select="'yes'" use-when="${test}"/>`);
}

describe('functions a static expression can call (XSLT §9.7)', () => {
  it('include the five XSLT functions about the processor', () => {
    const tests = [
      "element-available('xsl:map')",
      "function-available('concat')",
      "type-available('xs:integer')",
      'exists(available-system-properties())',
      "system-property('xsl:version') = '3.0'",
    ];
    expect(tests.map((test) => transform(useWhenTemplate(test)))).toEqual(tests.map(() => 'yes'));
  });

  it('exclude the other XSLT functions: XPST0017 for a call, saying why', () => {
    expect(compileCodeOf(useWhenTemplate('exists(current-output-uri#0)'))).toBe('XPST0017');
    const error = compileErrorOf(useWhenTemplate("key('k', 1)"));
    expect(error?.code).toBe('XPST0017');
    expect(error?.message).toContain('a static expression cannot call it');
  });

  it('are those function-available and function-lookup find, of any arity or of one', () => {
    const tests = [
      "not(function-available('key'))",
      "not(function-available('current-group', 0))",
      "function-available('concat', 3)",
      "empty(function-lookup(QName('http://www.w3.org/2005/xpath-functions', 'key'), 2))",
    ];
    expect(tests.map((test) => transform(useWhenTemplate(test)))).toEqual(tests.map(() => 'yes'));
  });

  it('exclude the functions the stylesheet declares, with the usual message for a missing function', () => {
    const declarations = `<xsl:function name="f:g"><xsl:sequence select="1"/></xsl:function>
      ${useWhenTemplate('f:g()')}`;
    const error = compileErrorOf(declarations);
    expect(error?.code).toBe('XPST0017');
    expect(error?.message).not.toContain('a static expression cannot call it');
  });
});
