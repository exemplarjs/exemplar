import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { describeItem, errorCode, evaluate } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const COLLATION = '"http://www.w3.org/2005/xpath-functions/collation/codepoint"';

describe('aggregate functions', () => {
  it('sum numbers, promoting as they meet, with 0 or a given zero for none', () => {
    expectOutcomes([
      ['sum((1, 2))', 'xs:integer 3'],
      ['sum((1, 2.5))', 'xs:decimal 3.5'],
      ['sum((1, 2e0))', 'xs:double 3'],
      ['sum(())', 'xs:integer 0'],
      ['sum((), ())', ''],
      ['sum((), 0.0)', 'xs:decimal 0'],
      ['sum(//price)', 'xs:double 20.5'],
      ['sum((1, 2), 0)', 'xs:integer 3'],
      ['sum(("a", "b"))', 'error FORG0006'],
    ]);
  });

  it('average numbers', () => {
    expect(evaluate('avg((1, 2)), avg(())')).toEqual(['xs:decimal 1.5']);
  });

  it('find the greatest and least values, each keeping its own type within one primitive type', () => {
    expectOutcomes([
      ['max((1, 3, 2))', 'xs:integer 3'],
      ['min((1, 3, 2))', 'xs:integer 1'],
      ['max(())', ''],
      ['max((1, 2.5))', 'xs:decimal 2.5'],
      ['max((3, 2.5))', 'xs:integer 3'],
      ['max((1, 2e0))', 'xs:double 2'],
      ['max((xs:short(1), xs:short(2)))', 'xs:short 2'],
      ['max((xs:positiveInteger(123), xs:unsignedShort(124)))', 'xs:unsignedShort 124'],
      ['min((xs:positiveInteger(123), xs:unsignedShort(124)))', 'xs:positiveInteger 123'],
      ['max((1, xs:float(0.5)))', 'xs:float 1'],
      ['min((xs:float(3), 2.5))', 'xs:float 2.5'],
      ['max((xs:float(1), 2e0))', 'xs:double 2'],
      ['max(("a", "b"))', 'xs:string b'],
      [`min(("a", xs:anyURI("b")), ${COLLATION})`, 'xs:string a'],
      ['max(xs:NCName("n"))', 'xs:NCName n'],
      ['max((xs:NCName("a"), xs:anyURI("b")))', 'xs:string b'],
      ['max((xs:token("z"), xs:anyURI("b")))', 'xs:token z'],
      ['max((true(), false()))', 'xs:boolean true'],
      ['max(//price)', 'xs:double 12'],
    ]);
  });

  it('promote any number of values', () => {
    expect(evaluate('max((1 to 200000, 1e0)), min((1e0, 1 to 200000))')).toEqual(['xs:double 200000', 'xs:double 1']);
  });

  it('give NaN when a value is NaN, once all values compare', () => {
    expect(evaluate('max((1, xs:double("NaN"))), min((xs:float("NaN"), 1))')).toEqual([
      'xs:double NaN',
      'xs:float NaN',
    ]);
    expect(errorCode('max((xs:double("NaN"), "a"))')).toBe('FORG0006');
    expect(errorCode('min((1, "a"))')).toBe('FORG0006');
  });

  it('find the greatest and least strings by the collation given', () => {
    const html = '"http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"';
    expect(evaluate(`max(("b", "A"), ${html}), min(("b", "A"), ${html}), max(("b", "A"))`)).toEqual([
      'xs:string b',
      'xs:string A',
      'xs:string b',
    ]);
  });
});

describe('aggregate functions on dates, times and durations', () => {
  const compiler = new XPathCompiler();
  /** Evaluates an expression in an implicit timezone, describing each item of its result. */
  const evaluateIn = (expression: string, implicitTimezone: string): string[] =>
    compiler
      .compile(expression)
      .evaluate(null, { temporal: { implicitTimezone } })
      .toArray()
      .map((item) => describeItem(item));

  it('sum and average durations of one ordered subtype (F&O §14.4 examples)', () => {
    expectOutcomes([
      ['sum((xs:yearMonthDuration("P20Y"), xs:yearMonthDuration("P10M")))', 'xs:yearMonthDuration P20Y10M'],
      ['avg((xs:yearMonthDuration("P20Y"), xs:yearMonthDuration("P10M")))', 'xs:yearMonthDuration P10Y5M'],
      ['avg((xs:dayTimeDuration("PT1H"), xs:dayTimeDuration("PT2H")))', 'xs:dayTimeDuration PT1H30M'],
      ['sum((), xs:dayTimeDuration("PT0S"))', 'xs:dayTimeDuration PT0S'],
      ['sum(xs:dayTimeDuration("P1D"), ())', 'xs:dayTimeDuration P1D'],
    ]);
  });

  it('raise FORG0006 for durations of mixed subtypes, xs:duration, or durations with numbers', () => {
    expect(errorCode('sum((xs:yearMonthDuration("P1Y"), xs:dayTimeDuration("P1D")))')).toBe('FORG0006');
    expect(errorCode('avg((xs:duration("P1Y"), xs:duration("P1Y")))')).toBe('FORG0006');
    expect(errorCode('sum((xs:dayTimeDuration("P1D"), 1))')).toBe('FORG0006');
    expect(errorCode('sum((xs:date("2024-01-01"), xs:date("2024-01-02")))')).toBe('FORG0006');
  });

  it('find the latest and earliest dates and times, in the implicit timezone', () => {
    expect(
      evaluate(
        'max((xs:date("2004-01-01Z"), xs:date("2005-01-01Z"))), min((xs:dayTimeDuration("PT1H"), xs:dayTimeDuration("PT2M")))'
      )
    ).toEqual(['xs:date 2005-01-01Z', 'xs:dayTimeDuration PT2M']);
    expect(evaluateIn('min((xs:time("10:00:00"), xs:time("09:30:00Z")))', '+01:00')).toEqual(['xs:time 10:00:00']);
    expect(evaluateIn('min((xs:time("10:00:00"), xs:time("09:30:00Z")))', 'Z')).toEqual(['xs:time 09:30:00Z']);
  });

  it('raise FORG0006 for values without an order', () => {
    expect(errorCode('max((xs:gYear("2024"), xs:gYear("2025")))')).toBe('FORG0006');
    expect(errorCode('min((xs:yearMonthDuration("P1Y"), xs:dayTimeDuration("P1D")))')).toBe('FORG0006');
  });
});
