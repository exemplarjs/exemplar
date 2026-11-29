import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  Decimal,
  Duration,
  XdmAtomicValue,
  type XdmFunction,
  type XdmItem,
  XdmNode,
  XMLGregorianCalendar,
} from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { type Converters, XPathCompiler, XPathException } from '@/index';
import { BOOKS, fixtureOptions } from './fixtures.ts';
import { METHODS } from './methods.ts';
import { COMPILER_OPTIONS, valueText } from './regimes.ts';

const compiler = new XPathCompiler(COMPILER_OPTIONS);

/** The first book, a node a variable can take. */
const DUNE = compiler.compile('//book[1]').selectNodes(BOOKS, fixtureOptions(false))[0] as XdmNode;

/** A function item and an array, made by XPath, which variables can take. */
const [UPPER_CASE] = compiler.compile('upper-case#1').evaluate();
const [PAIR] = compiler.compile('[1, (2, 3)]').evaluate();

/** An amount of money in cents, as a class the compiler's converters know. */
class Money {
  readonly cents: bigint;

  constructor(cents: bigint) {
    this.cents = cents;
  }
}

/** The cents in an amount: an integer, or a decimal of at most two places. */
function centsOf(amount: bigint | Decimal): bigint {
  return typeof amount === 'bigint' ? amount * 100n : amount.multiply(Decimal.of(100n)).truncate();
}

/** Converters that give decimals, and integers as decimals derive from them, as Money, and take Money back. */
const MONEY: Converters = {
  'xs:decimal': {
    toJS: (value) => new Money(centsOf(value.value as bigint | Decimal)),
    fromJS: (value) => (value instanceof Money ? XdmAtomicValue.decimal(Decimal.of(value.cents, 2)) : undefined),
  },
  'xs:boolean': { toJS: (value) => (value.value === true ? 'yes' : 'no') },
};

describe.each(METHODS)('typed variables, $name', (methods) => {
  it.each([
    ['xs:integer', 5, ['xs:integer 5']],
    ['xs:integer', 9_007_199_254_740_993n, ['xs:integer 9007199254740993']],
    ['xs:short', 7, ['xs:short 7']],
    ['xs:decimal', 0.1, ['xs:decimal 0.1']],
    ['xs:double', 1.5, ['xs:double 1.5']],
    ['xs:float', 0.5, ['xs:float 0.5']],
    ['xs:boolean', true, ['xs:boolean true']],
    ['xs:string', 'a', ['xs:string a']],
    ['xs:anyURI', 'http://x.org/', ['xs:anyURI http://x.org/']],
    ['xs:date', '2024-02-29', ['xs:date 2024-02-29']],
    ['xs:date', new Date('2024-02-29T12:00:00Z'), ['xs:date 2024-02-29Z']],
    ['xs:dateTime', new Date('2024-02-29T12:00:00Z'), ['xs:dateTime 2024-02-29T12:00:00Z']],
    ['xs:dayTimeDuration', 'PT1H', ['xs:dayTimeDuration PT1H']],
    ['xs:hexBinary', new Uint8Array([1, 255]), ['xs:hexBinary 01FF']],
    ['xs:base64Binary', new Uint8Array([1, 2]), ['xs:base64Binary AQI=']],
    ['xs:decimal', XdmAtomicValue.integer(4n), ['xs:integer 4']],
    ['xs:integer*', [1, 2], ['xs:integer 1', 'xs:integer 2']],
    ['xs:integer?', null, []],
    ['xs:integer+', 7, ['xs:integer 7']],
    ['empty-sequence()', [], []],
    ['element(book)', DUNE, ['element book']],
    ['map(xs:string, xs:integer)', { a: 1 }, ['map{xs:string a: xs:integer 1}']],
    ['map(*)', new Map([['k', 'v']]), ['map{xs:string k: xs:string v}']],
    ['array(xs:integer)', [[1, 2]], ['[xs:integer 1, xs:integer 2]']],
    ['array(*)', PAIR, ['[xs:integer 1, (xs:integer 2, xs:integer 3)]']],
    ['function(xs:string?) as xs:string', UPPER_CASE, ['function fn:upper-case#1']],
  ] as const)('binds %s from %o', async (type, value, expected) => {
    const executable = compiler.compile('$v', { variables: { v: type } });
    const options = { variables: { v: value } as Record<string, unknown> };
    expect(valueText(await methods.call('evaluate', executable as never, null, options))).toEqual(expected);
  });

  it('binds variables declared by name alone as their JavaScript values give them', async () => {
    const executable = compiler.compile('$a, $dc:b, $c', { variables: ['a', 'dc:b', 'c'] });
    const value = await methods.call('evaluate', executable, null, {
      variables: { a: [1, 'x'], 'dc:b': 2n, c: undefined },
    });
    expect(valueText(value)).toEqual(['xs:double 1', 'xs:string x', 'xs:integer 2']);
  });

  it.each([
    ['xs:integer', 'abc', 'FORG0001', '"abc" is not a valid xs:integer'],
    ['xs:integer', [1, 2], 'XPTY0004', 'The variable $v must be xs:integer, but was given 2 items'],
    ['xs:integer+', [], 'XPTY0004', 'The variable $v must be xs:integer+, but was given 0 items'],
    ['element()', 'book', 'XPTY0004', 'The variable $v must be element(), but was given a value of type xs:string'],
  ])('raises an XPathException for a %s given %o', async (type, value, code, description) => {
    const executable = compiler.compile('$v', { variables: { v: type } });
    const error = await methods
      .call('evaluate', executable as never, null, { variables: { v: value } })
      .catch((error_: unknown) => error_);
    expect(error).toBeInstanceOf(XPathException);
    expect(error).toMatchObject({ code, description });
  });

  it('raises an InvalidArgumentError for a value with no XPath value', async () => {
    const executable = compiler.compile('$v', { variables: { v: 'xs:string' } });
    await expect(
      methods.call('evaluate', executable as never, null, { variables: { v: Symbol('s') } })
    ).rejects.toThrow(new InvalidArgumentError('Symbol(s) has no XPath value; add a converter for it'));
  });

  it('gives atomic values as JavaScript values by default', async () => {
    const executable =
      compiler.compile(`(1, 2.5, 1.5e0, xs:float(0.5), true(), 'a', xs:untypedAtomic('u'), xs:anyURI('u:x'),
      xs:hexBinary('01FF'), xs:date('2024-02-29'), xs:dayTimeDuration('PT1H'), xs:QName('dc:title'))`);
    const [integer, decimal, double, float, boolean, string, untyped, uri, binary, date, duration, qname] =
      await methods.call('evaluateJS', executable, null);
    expect([integer, decimal, double, float, boolean, string, untyped, uri]).toEqual([
      1,
      2.5,
      1.5,
      0.5,
      true,
      'a',
      'u',
      'u:x',
    ]);
    expect(binary).toEqual(new Uint8Array([1, 255]));
    expect(date).toBeInstanceOf(XMLGregorianCalendar);
    expect(String(date)).toBe('2024-02-29');
    expect(duration).toBeInstanceOf(Duration);
    expect(String(duration)).toBe('PT1H');
    expect(qname).toBe('dc:title');
  });

  it('gives maps as Maps and arrays as lists, their members converted in turn, and other items as they are', async () => {
    const executable = compiler.compile(
      "map {'none': (), 'one': [1, (2, 3)], 'map': map {1: 'x'}}, //book[1], upper-case#1"
    );
    const [map, book, upperCase] = await methods.call('evaluateJS', executable, BOOKS);
    expect(map).toEqual(
      new Map<string, unknown>([
        ['none', null],
        ['one', [1, [2, 3]]],
        ['map', new Map([[1, 'x']])],
      ])
    );
    expect(book).toBeInstanceOf(XdmNode);
    expect((book as XdmNode).localName).toBe('book');
    expect((upperCase as XdmFunction).arity).toBe(1);
  });

  it.each([
    [
      "xs:integer('9007199254740993')",
      '9007199254740993 is too large for a JavaScript number; use a converter to bigint',
    ],
    ["xs:decimal('9007199254740993.5')", '9007199254740993.5 is too large for a JavaScript number; use a converter'],
  ])('raises a RangeError for the JavaScript value of %s', async (expression, message) => {
    await expect(methods.call('evaluateJS', compiler.compile(expression), null)).rejects.toThrow(
      new RangeError(message)
    );
  });

  it('converts values both ways by the converters of their type or its nearest base type', async () => {
    const money = new XPathCompiler<Money>({ converters: MONEY });
    const executable = money.compile('$price * 2, 3, $any, 1 = 1', {
      variables: { price: 'xs:decimal', any: 'item()' },
    });
    expectTypeOf<Parameters<typeof executable.evaluate>[1]['variables']['price']>().toEqualTypeOf<
      number | bigint | XdmItem | Money
    >();
    const options = { variables: { price: new Money(1250n), any: new Money(5n) } };
    const [doubled, three, any, yes] = await methods.call('evaluateJS', executable as never, null, options);
    expect([doubled, three, any]).toEqual([new Money(2500n), new Money(300n), new Money(5n)]);
    expect(yes).toBe('yes');
  });
});

describe('typed variables, at compile time', () => {
  it.each([
    ['a b', 'XPST0003', '"a b" is not a variable name'],
    ['zz:a', 'XPST0081', 'The prefix "zz" is not bound to a namespace'],
  ])('raises an XPathException for the variable name %s', (name, code, description) => {
    expect(() => compiler.compile('1', { variables: [name] })).toThrow(expect.objectContaining({ code, description }));
  });

  it('raises an XPathException for a declared type it cannot read', () => {
    expect(() => compiler.compile('$v', { variables: { v: 'xs:nope' } })).toThrow(
      expect.objectContaining({ code: 'XPST0051' })
    );
  });

  it('types the values of declared variables', () => {
    const executable = compiler.compile('$n, $d, $s', {
      variables: { n: 'xs:integer', d: 'xs:date?', s: 'xs:string*' },
    });
    type Values = Parameters<typeof executable.evaluate>[1]['variables'];
    expectTypeOf<Values['n']>().toEqualTypeOf<number | bigint | XdmItem>();
    expectTypeOf<Values['d']>().toEqualTypeOf<Date | XMLGregorianCalendar | string | XdmItem | null | undefined>();
    expectTypeOf<Values['s']>().toEqualTypeOf<readonly (string | XdmItem)[] | string | XdmItem | null | undefined>();
    // The types refuse what the conversion refuses: a string is no xs:integer.
    // @ts-expect-error -- a string is no xs:integer
    expect(() => executable.evaluate(null, { variables: { n: 'one', d: null, s: [] } })).toThrow(
      expect.objectContaining({ code: 'FORG0001' })
    );
  });
});
