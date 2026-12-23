import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmMap, XdmValue } from '@exemplarjs/xdm';
import { defineFunction } from '@/functions/signatures';
import {
  type DecimalFormatProperties,
  type FunctionGroup,
  InvalidArgumentError,
  XPathCompiler,
  XPathException,
} from '@/index';
import { errorOf } from '../helpers/evaluate.ts';

/** The code of the error compiling an expression raises. */
function compileError(compile: () => unknown): string {
  return (errorOf(compile) as XPathException).code;
}

/** A collation that ignores case and accents. */
const PRIMARY = 'http://www.w3.org/2013/collation/UCA?strength=primary';

/** A compiler comparing strings by that collation where an expression names none. */
const insensitive = new XPathCompiler({ defaultCollation: PRIMARY });

describe('XPathCompiler', () => {
  it('has the function groups it is given, each function replacing its own of that name and arity', () => {
    const answer: FunctionGroup = {
      name: 'answer',
      functions: [defineFunction('fn:transform($options as map(*)) as map(*)', () => XdmValue.of(XdmMap.of([])))],
    };
    const compiler = new XPathCompiler({ functions: [answer] });
    expect(compiler.compile('map:size(transform(map {}))').evaluate().toArray()).toEqual([XdmAtomicValue.integer(0n)]);
  });

  it('has the default and named decimal formats it is given, which format-number reads', () => {
    const compiler = new XPathCompiler({
      decimalFormat: { decimalSeparator: ',', groupingSeparator: '.' },
      decimalFormats: { ch: { decimalSeparator: '·' }, 'Q{urn:app}arabic': { zeroDigit: '٠' } },
    });
    const evaluateFormats = (expression: string) => compiler.compile(expression).evaluateString(null);
    expect(evaluateFormats("format-number(1234.5, '#.##0,0')")).toBe('1.234,5');
    expect(evaluateFormats("format-number(1234.5, '#,##0·0', 'ch')")).toBe('1,234·5');
    expect(evaluateFormats("format-number(42, '٠٠', 'Q{urn:app}arabic')")).toBe('٤٢');
    // One call reads its picture by whichever format it is given each time.
    const each = "('ch', '', 'ch', '') ! format-number(1234.5, '0,000', if (. = '') then () else .)";
    expect(evaluateFormats(`string-join(${each}, ' ')`)).toBe('1,234 1234,500 1,234 1234,500');
    // A property given as undefined is left at its default, as one not given is.
    const minus = { minusSign: undefined } as unknown as DecimalFormatProperties;
    const plain = new XPathCompiler({ decimalFormat: minus }).compile("format-number(-1, '0')").evaluateString(null);
    expect(plain).toBe('-1');
  });

  it('refuses a decimal format whose properties no format can have', () => {
    const compileWithFormats = (decimalFormats: Record<string, object>) => () => new XPathCompiler({ decimalFormats });
    expect(compileWithFormats({ ch: { decimalSeparator: ',,' } })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: { decimalSeparator: ',', groupingSeparator: ',' } })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: { zeroDigit: '1' } })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ 'p:ch': {} })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ 'Q{urn': {} })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: {}, 'Q{}ch': {} })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: { 'decimal-separator': ',' } })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: { digit: '5' } })).toThrow(InvalidArgumentError);
    expect(compileWithFormats({ ch: { exponentSeparator: '.' } })).toThrow(InvalidArgumentError);
  });

  it('knows the standard prefixes and the ones it is given', () => {
    const compiler = new XPathCompiler({ namespaces: { p: 'urn:p' } });
    expect(compiler.compile('namespace-uri-from-QName(xs:QName("p:a")), math:pi() > 3').evaluateStrings()).toEqual([
      'urn:p',
      'true',
    ]);
  });

  it('reports static errors when compiling, with their position', () => {
    const compiler = new XPathCompiler();
    expect(compileError(() => compiler.compile('1 +'))).toBe('XPST0003');
    expect(compileError(() => compiler.compile('$x'))).toBe('XPST0008');
    expect(compileError(() => compiler.compile('q:a'))).toBe('XPST0081');
    expect(compileError(() => compiler.compile('Q{http://www.w3.org/2000/xmlns/}a'))).toBe('XQST0070');
    expect(compileError(() => compiler.compile('schema-element(q:a)'))).toBe('XPST0081');
    expect(compileError(() => compiler.compile('schema-element(a)'))).toBe('XPST0008');
    expect(compileError(() => compiler.compile('. instance of element(a, xs:nonsense)'))).toBe('XPST0008');
  });

  it('declares variables by name, or by name and type, prefixes and all', () => {
    const compiler = new XPathCompiler({ namespaces: { p: 'urn:p' } });
    expect(
      compiler
        .compile('$a', { variables: ['a'] })
        .evaluate(null, { variables: { a: 'x' } })
        .toArray()
    ).toEqual([XdmAtomicValue.string('x')]);
    expect(compiler.compile('$p:a', { variables: ['p:a'] }).evaluateString(null, { variables: { 'p:a': 'x' } })).toBe(
      'x'
    );
    expect(
      compiler
        .compile('$a', { variables: { a: 'xs:string?' } })
        .evaluate(null, { variables: { a: undefined } })
        .toArray()
    ).toEqual([]);
    expect(compileError(() => compiler.compile('1', { variables: ['a b'] }))).toBe('XPST0003');
    expect(compileError(() => compiler.compile('1', { variables: ['q:a'] }))).toBe('XPST0081');
    expect(compileError(() => compiler.compile('1', { variables: { a: 'xs:string xs:string' } }))).toBe('XPST0003');
    expect(compileError(() => compiler.compile('1', { variables: { a: 'xs:nonsense' } }))).toBe('XPST0051');
  });

  it('types the values of declared variables', () => {
    const compiler = new XPathCompiler();
    const typed = compiler.compile('$min', {
      variables: { min: 'xs:integer', names: 'xs:string*', node: 'element()?' },
    });
    expect(typed.evaluate(null, { variables: { min: 1, names: ['a'], node: null } })).toHaveLength(1);
    // Calls that must not compile, checked by the type checker and never run.
    const wrongType = (): unknown =>
      // @ts-expect-error -- min is an integer, not a string
      typed.evaluate(null, { variables: { min: 'a', names: [], node: null } });
    const missing = (): unknown =>
      // @ts-expect-error -- every declared variable needs a value
      typed.evaluate(null, { variables: { min: 1 } });
    const untyped = compiler.compile('1');
    const extra = (): unknown =>
      // @ts-expect-error -- an expression without variables takes none
      untyped.evaluate(null, { variables: { x: 1 } });
    expect([wrongType, missing, extra].every((call) => typeof call === 'function')).toBe(true);
  });

  it('compares and sorts strings by its default collation where an expression names none', () => {
    const compared = insensitive.compile("$a = 'A', compare($a, 'A'), index-of(('b', 'A'), $a), default-collation()", {
      variables: ['a'],
    });
    expect(compared.evaluateStrings(null, { variables: { a: 'a' } })).toEqual(['true', '0', '2', PRIMARY]);
    expect(insensitive.compile("'a' = 'A'").evaluateBoolean()).toBe(true);
    expect(new XPathCompiler().compile("'a' = 'A'").evaluateBoolean()).toBe(false);
    expect(() => new XPathCompiler({ defaultCollation: 'urn:none' })).toThrow(
      'The collation urn:none is not supported'
    );
  });

  it('compares strings by its default collation in value and general comparisons, whatever their operands', () => {
    const comparisons = [
      "$a eq 'A'",
      "($a, 'b') = ('A', 'c')",
      "$a = ('A', 'c')",
      "parse-xml('<x>a</x>')/x = ('A', 'c')",
      "parse-xml('<x>a</x>')/x = 'A'",
    ];
    const compiled = insensitive.compile(comparisons.join(', '), { variables: ['a'] });
    expect(compiled.evaluateStrings(null, { variables: { a: 'a' } })).toEqual(comparisons.map(() => 'true'));
  });

  it('compares dates by the implicit timezone, whatever its default collation', () => {
    const compiled = insensitive.compile("xs:date('2026-12-05') = xs:date('2026-12-05+01:00')");
    expect(compiled.evaluateBoolean(null, { temporal: { implicitTimezone: '+01:00' } })).toBe(true);
  });

  it('keeps the executables it makes, unless it is told to compile afresh each time', () => {
    const compiler = new XPathCompiler({ cache: false });
    expect(compiler.compile('1 + 1')).not.toBe(compiler.compile('1 + 1'));
    const keeping = new XPathCompiler();
    const sum = keeping.compile('1 + $n', { variables: ['n'] });
    expect(keeping.compile('1 + $n', { variables: ['n'] })).toBe(sum);
    expect(sum.evaluateNumber(null, { variables: { n: 2 } })).toBe(3);
    // The same text with other variables, or with their types, is another expression.
    expect(keeping.compile('1 + $n', { variables: { n: 'xs:integer' } })).not.toBe(sum);
    expect(keeping.compile('1 + $n', { variables: ['m', 'n'] })).not.toBe(sum);
    // A variable declared with no type, as untyped callers can, is still a variable declared.
    const untyped = { n: undefined } as unknown as Record<string, string>;
    expect(keeping.compile('1', { variables: untyped })).not.toBe(keeping.compile('1', { variables: {} }));
    expect(new XPathCompiler().compile('1 + $n', { variables: ['n'] })).not.toBe(sum);
  });

  it('keeps no expression that does not compile, and past its capacity of 256 drops the one used longest ago', () => {
    const keeping = new XPathCompiler();
    expect(compileError(() => keeping.compile('1 +'))).toBe('XPST0003');
    expect(compileError(() => keeping.compile('1 +'))).toBe('XPST0003');
    const first = keeping.compile('0');
    const second = keeping.compile('1');
    for (let number = 2; number < 256; number++) keeping.compile(String(number));
    expect(keeping.compile('0')).toBe(first);
    keeping.compile('256');
    expect(keeping.compile('0')).toBe(first);
    expect(keeping.compile('1')).not.toBe(second);
  });

  it('applies its default element namespace and base URI', () => {
    const compiler = new XPathCompiler({ defaultElementNamespace: 'urn:d', baseURI: 'http://e.com/' });
    expect(compiler.compile('namespace-uri-from-QName(xs:QName("a")), static-base-uri()').evaluateStrings()).toEqual([
      'urn:d',
      'http://e.com/',
    ]);
  });

  it('raises XQST0070 for any name in the xmlns namespace, however it gets there', () => {
    const xmlns = 'http://www.w3.org/2000/xmlns/';
    expect(compileError(() => new XPathCompiler({ namespaces: { x: xmlns } }).compile('x:a'))).toBe('XQST0070');
    expect(compileError(() => new XPathCompiler({ defaultElementNamespace: xmlns }).compile('a'))).toBe('XQST0070');
  });

  it('gives the span of the text a static error was found in, and its description apart', () => {
    const compiler = new XPathCompiler();
    const thrown = (run: () => unknown) => {
      const { code, description, location } = errorOf(run) as XPathException;
      return { code, description, location };
    };
    expect(thrown(() => compiler.compile('count($chep)'))).toEqual({
      code: 'XPST0008',
      description: 'The variable $chep is not declared',
      location: { line: 1, column: 7, offset: 6, endOffset: 11 },
    });
    expect(thrown(() => compiler.compile('1 + q:a')).location).toMatchObject({ offset: 4, endOffset: 7 });
    expect(thrown(() => compiler.compile('1', { variables: ['a b'] })).location).toMatchObject({
      offset: 0,
      endOffset: 3,
    });
    expect(thrown(() => compiler.compile('1', { variables: { a: 'xs:string xs:string' } })).location).toMatchObject({
      offset: 10,
      endOffset: 19,
    });
  });

  it('reports columns in code units, counting a character beyond the BMP as two', () => {
    const error = errorOf(() => new XPathCompiler().compile('"\u{10000}\u{10000}" +')) as XPathException;
    expect(error.location?.column).toBe(9);
  });
});
