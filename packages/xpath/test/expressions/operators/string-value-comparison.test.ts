import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes, outcomeOf } from '../../helpers/outcomes.ts';

const TREE = parse('<r><a n="1" b="x"/><b n="2"/><c n="3" b="y"/></r>');
const SETTING = {
  contextItem: TREE,
  variables: {
    name: 'b',
    names: ['a', 'c'],
    two: doubles(2),
    mixed: ['b', ...doubles(2)],
    one: 1n,
    flag: true,
    none: [],
  },
};
const OPTIONS = { xpath10Compatible: true };
const COMPATIBLE = { ...SETTING, options: OPTIONS };

describe('a general comparison of one string with a value that reads nothing of the focus', () => {
  it('is built for one string or untyped value against such a value, either way round', () => {
    for (const text of ['local-name() = "a"', '"a" != name()', 'string(@n) = 1', '"a" = "b"'])
      expect(built(text).constructor.name, text).toBe('StringValueComparison');
    for (const text of ['local-name() = name()', 'local-name() = 1 to 2', '(name(), "a") = "a"', 'data(@n) > 1'])
      expect(built(text).constructor.name, text).not.toBe('StringValueComparison');
  });

  it('compares the string as a general comparison would, with each item of the value', () => {
    expectOutcomes(
      [
        ['//*[local-name() = $name]/@n/string()', 'xs:string 2'],
        ['//*[local-name() = $names]/@n/string()', 'xs:string 1, xs:string 3'],
        ['//*[local-name() != $name]/@n/string()', 'xs:string 1, xs:string 3'],
        ['//*[local-name() > "a"]/@n/string()', 'xs:string 2, xs:string 3'],
        ['//*["b" < local-name()]/@n/string()', 'xs:string 3'],
        ['//*[local-name() = ()]', ''],
        ['//*[local-name() = /r/a/@b]/@n/string()', ''],
        ['//*[name() = //@b]', ''],
        ['//*[data(@n) = $two]/@n/string()', 'xs:string 2'],
        ['//*[data(@n) > 1]/@n/string()', 'xs:string 2, xs:string 3'],
        ['//*[data(@none) = 1]', ''],
        ['//*[xs:string(@none) = "a"]', ''],
        ['//*[local-name() = $mixed]', 'error XPTY0004'],
        ['//*[local-name() = 1]', 'error XPTY0004'],
        ['//*[local-name() = [$name]]/@n/string()', 'xs:string 2'],
        ['"b" = $mixed', 'xs:boolean true'],
        ['//*[local-name() = xs:anyURI("b")]/@n/string()', 'xs:string 2'],
        ['xs:untypedAtomic(" b ") = xs:anyURI("b")', 'xs:boolean true'],
        ['" b " = xs:anyURI("b")', 'xs:boolean false'],
        ['"a" = "b"', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('gives the same as the general route, a string at a time', () => {
    for (const operator of ['=', '!=', '<', '>='])
      for (const value of ['"b"', '$names', '/r/c/@b', '()']) {
        const fast = `//*[local-name() ${operator} ${value}]`;
        const general = `//*[(local-name(), ()[. = 0]) ${operator} ${value}]`;
        expect(outcomeOf(fast, SETTING), fast).toBe(outcomeOf(general, SETTING));
      }
  });

  it('tests an attribute by its name alone, when every condition of its step reads only the name', () => {
    expectOutcomes(
      [
        ['/r/*/@*[local-name() = $name]/string()', 'xs:string x, xs:string y'],
        ['/r/*/@*[name() = "n"]/string()', 'xs:string 1, xs:string 2, xs:string 3'],
        ['/r/*/@*[local-name() = ("a", "b")]/string()', 'xs:string x, xs:string y'],
        ['/r/*/@*[local-name() > "a"]/string()', 'xs:string 1, xs:string x, xs:string 2, xs:string 3, xs:string y'],
        ['/r/*/@*[local-name() != "n"][local-name() = $name]/string()', 'xs:string x, xs:string y'],
        ['/r/*/@*[local-name() = "n"][. = "2"]/string()', 'xs:string 2'],
        ['/r/*/@Q{}*[local-name() = "b"]/string()', 'xs:string x, xs:string y'],
        ['count(/r/@*[local-name() = $name])', 'xs:integer 0'],
        ['/r/*/@*[concat(., "") = "x"]/string()', 'xs:string x'],
        ['/r/*/@*[string() = "y"]/string()', 'xs:string y'],
        ['/r/*/@*[local-name() = $two]', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('evaluates the value only once an attribute passes the node test, as a condition would be', () => {
    expectOutcomes(
      [
        ['count(/r/*/@none[local-name() = (1 div 0)])', 'xs:integer 0'],
        ['exists(/r/*/@none[name() = (1 div 0)])', 'xs:boolean false'],
        ['count(/r/*/@*[local-name() = (1 div 0)])', 'error FOAR0001'],
      ],
      SETTING
    );
  });
});

describe('a general comparison of one string with a value in XPath 1.0 compatibility mode', () => {
  it('is built for = and != against a value of any kind, and not to order', () => {
    for (const text of ['"x" = true()', '"x" != xs:date("2020-01-01")', 'local-name() = [1]'])
      expect(built(text, OPTIONS).constructor.name, text).toBe('StringValueComparison');
    expect(built('"x" < true()', OPTIONS).constructor.name).toBe('GeneralComparison');
  });

  it('compares as text while every item is a node, string or untyped value, and by the mode otherwise', () => {
    expectOutcomes(
      [
        ['//*[local-name() = $names]/@n/string()', 'xs:string 1, xs:string 3'],
        ['"1.0" = $one', 'xs:boolean true'],
        ['$flag = "yes"', 'xs:boolean true'],
        ['$flag != ""', 'xs:boolean true'],
        ['"2" = $mixed', 'xs:boolean true'],
        ['"x" = xs:date("2020-01-01")', 'xs:boolean false'],
        ['xs:date("2020-01-01") = "2020-01-01"', 'xs:boolean true'],
        ['xs:string(()) = false()', 'xs:boolean true'],
        ['xs:string(()) = $none', 'xs:boolean false'],
        ['local-name() = [1]', 'xs:boolean false'],
        ['count(/r/*/@*[local-name() = $flag])', 'xs:integer 5'],
        ['count(/r/*/@*[local-name() = $name])', 'xs:integer 2'],
      ],
      COMPATIBLE
    );
  });

  it('gives the same as the general route in the mode', () => {
    for (const operator of ['=', '!='])
      for (const value of [
        '"b"',
        '$names',
        '$one',
        '$flag',
        '$none',
        '$mixed',
        '/r/c/@b',
        'xs:date("2020-01-01")',
        '[1]',
      ]) {
        const fast = `//*[local-name() ${operator} ${value}]`;
        const general = `//*[(local-name(), ()[. = 0]) ${operator} ${value}]`;
        expect(outcomeOf(fast, COMPATIBLE), fast).toBe(outcomeOf(general, COMPATIBLE));
      }
  });
});
