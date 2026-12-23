import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { errorCode } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a cast', () => {
  it('casts the one value of its operand to a type', () => {
    expectOutcomes(
      [
        ['"1" cast as xs:integer', 'xs:integer 1'],
        ['1 cast as xs:string', 'xs:string 1'],
        ['"1.5" cast as xs:double', 'xs:double 1.5'],
        ['//book[1]/price cast as xs:integer', 'xs:integer 12'],
        ['//book[2]/price cast as xs:decimal', 'xs:decimal 8.5'],
        ['() cast as xs:integer?', ''],
        ['$text cast as xs:string', 'xs:string b'],
        ['"2020-01-01" cast as xs:date', 'xs:date 2020-01-01'],
        ['1 cast as xs:boolean', 'xs:boolean true'],
        ['"a b" cast as xs:NMTOKENS', 'xs:NMTOKEN a, xs:NMTOKEN b'],
        ['"1" cast as xs:numeric', 'xs:double 1'],
        ['1.5 cast as xs:numeric', 'xs:decimal 1.5'],
        ['//book[1]/@year cast as xs:integer + 1', 'xs:integer 1966'],
        ['"p:a" cast as xs:string', 'xs:string p:a'],
      ],
      SETTING
    );
  });

  it('is the cast a constructor function makes, which takes the empty sequence', () => {
    expectOutcomes(
      [
        ['xs:integer("1")', 'xs:integer 1'],
        ['xs:integer(())', ''],
        ['xs:string(1)', 'xs:string 1'],
        ['xs:double("1e3")', 'xs:double 1000'],
        ['xs:date("2020-01-01")', 'xs:date 2020-01-01'],
        ['xs:integer(//book[1]/price)', 'xs:integer 12'],
        ['xs:NMTOKENS("a b")', 'xs:NMTOKEN a, xs:NMTOKEN b'],
        ['xs:numeric("1")', 'xs:double 1'],
        ['//book[xs:decimal(price) gt 10]', 'element book #2'],
        ['xs:integer($numbers[1]) + 1', 'xs:integer 6'],
        ['xs:boolean("true")', 'xs:boolean true'],
        ['xs:QName("a")', 'xs:QName a'],
      ],
      SETTING
    );
  });

  it('raises the errors of the cast', () => {
    expectOutcomes(
      [
        ['"a" cast as xs:integer', 'error FORG0001'],
        ['() cast as xs:integer', 'error XPTY0004'],
        ['(1, 2) cast as xs:integer', 'error XPTY0004'],
        ['//book cast as xs:string', 'error XPTY0004'],
        ['xs:integer("a")', 'error FORG0001'],
        ['xs:integer((1, 2))', 'error XPTY0004'],
        ['xs:date("x")', 'error FORG0001'],
        ['1 cast as xs:NMTOKENS', 'error XPTY0004'],
        ['"" cast as xs:NMTOKENS', 'error FORG0001'],
        ['1 cast as xs:error', 'error FORG0001'],
        ['$text cast as xs:integer', 'error FORG0001'],
        ['"1" cast as xs:anyAtomicType', 'error XPST0080'],
        ['"1" cast as xs:NOTATION', 'error XPST0080'],
        ['"1" cast as nothing', 'error XPST0051'],
        ['xs:QName("none:a")', 'error FONS0004'],
      ],
      SETTING
    );
  });

  it('casts a literal once, when it is built, and knows the type of what it gives', () => {
    expect(built('"1" cast as xs:integer').constructor.name).toBe('Literal');
    expect(built('xs:integer("1")').constructor.name).toBe('Literal');
    expect(built('"a" cast as xs:integer').constructor.name).toBe('CastAs');
    expect(built('"a b" cast as xs:NMTOKENS').constructor.name).toBe('CastAs');
    expect(built('a cast as xs:integer').type).toMatchObject({ items: 'atomic', cardinality: 'one' });
    expect(built('a cast as xs:integer?').type).toMatchObject({ cardinality: 'optional' });
    expect(built('xs:integer(a)').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('xs:numeric(a)').type).toEqual({ items: 'atomic', cardinality: 'many' });
    expect(built('xs:NMTOKENS(a)').type).toEqual({ items: 'atomic', cardinality: 'many' });
  });

  it('raises a static error for a type named as every object has a member, as for any type there is not', () => {
    for (const name of ['nonsense', 'toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__']) {
      expect(errorCode(`xs:${name}("a")`), name).toBe('XPST0017');
      expect(errorCode(`"a" => xs:${name}()`), name).toBe('XPST0017');
      expect(errorCode(`xs:${name}#1`), name).toBe('XPST0017');
      expect(errorCode(`"1" cast as xs:${name}`), name).toBe('XPST0051');
      expect(errorCode(`"1" castable as xs:${name}`), name).toBe('XPST0051');
    }
  });
});
