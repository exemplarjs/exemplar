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
import { Attribute, InvalidArgumentError, QName } from '@exemplarjs/xml';
import { type Converters, XPathCompiler, XPathException } from '@/index';
import { SYNCHRONOUS } from '@/runtime/awaitable';
import { BOOKS, fixtureOptions } from './fixtures.ts';
import { METHODS } from './methods.ts';
import { COMPILER_OPTIONS, valueText } from './regimes.ts';

const compiler = new XPathCompiler(COMPILER_OPTIONS);

/** The first book, a node a variable can take. */
const DUNE = compiler.compile('//book[1]').selectNodes(BOOKS, fixtureOptions(SYNCHRONOUS))[0] as XdmNode;

/** A function item and an array, made by XPath, which variables can take. */
const [UPPER_CASE] = compiler.compile('upper-case#1').evaluate();
const [PAIR] = compiler.compile('[1, (2, 3)]').evaluate();

/** An event at the epoch, and a name in a namespace, as the classes that hold them. */
const EPOCH = new Date(0);
const TITLE = new QName('urn:books', 'title', 'b');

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
    ['xs:QName', TITLE, ['xs:QName b:title']],
    ['xs:QName?', 'title', ['xs:QName title']],
    ['document-node()', BOOKS, ['document']],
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
    expect(valueText(value)).toEqual(['xs:integer 1', 'xs:string x', 'xs:integer 2']);
  });

  it.each<[string, unknown, readonly string[]]>([
    ['a whole number', 1_234_567, ['xs:integer 1234567']],
    ['a negative whole number', -3, ['xs:integer -3']],
    ['the largest whole number held exactly', Number.MAX_SAFE_INTEGER, ['xs:integer 9007199254740991']],
    ['a whole number too large to be held exactly', 2 ** 53, ['xs:double 9.007199254740992E15']],
    ['negative zero', -0, ['xs:double -0']],
    ['a number with a fraction', 0.5, ['xs:double 0.5']],
    ['NaN', Number.NaN, ['xs:double NaN']],
    ['infinity', Number.POSITIVE_INFINITY, ['xs:double INF']],
    ['a bigint', 10n ** 20n, ['xs:integer 100000000000000000000']],
    ['a string of digits', '10', ['xs:string 10']],
    ['a boolean', false, ['xs:boolean false']],
    ['a Date', EPOCH, ['xs:dateTime 1970-01-01T00:00:00Z']],
    ['bytes', new Uint8Array([1, 2]), ['xs:base64Binary AQI=']],
    ['a QName', TITLE, ['xs:QName b:title']],
    ['null', null, []],
    ['a list', [1, 'x', null, true], ['xs:integer 1', 'xs:string x', 'xs:boolean true']],
    ['a list in a list', [[1, 2.5]], ['[xs:integer 1, xs:double 2.5]']],
    [
      'a plain object',
      { a: 1, b: [2, 3] },
      ['map{xs:string a: xs:integer 1, xs:string b: (xs:integer 2, xs:integer 3)}'],
    ],
    ['a Map', new Map([[1, 'x']]), ['map{xs:integer 1: xs:string x}']],
  ])('gives %s the type its value has, for a variable with no type', async (_, value, expected) => {
    const executable = compiler.compile('$v', { variables: ['v'] });
    expect(valueText(await methods.call('evaluate', executable, null, { variables: { v: value } }))).toEqual(expected);
  });

  it.each([
    ['item()', 5, 'xs:integer 5'],
    ['xs:anyAtomicType', 5, 'xs:integer 5'],
    ['xs:numeric', 5, 'xs:integer 5'],
    ['xs:numeric', 5.5, 'xs:double 5.5'],
    ['xs:double', 5, 'xs:double 5'],
    ['xs:float', 5, 'xs:float 5'],
    ['xs:decimal', 5, 'xs:decimal 5'],
    ['xs:unsignedByte', 255, 'xs:unsignedByte 255'],
    ['xs:double', 5n, 'xs:double 5'],
    ['xs:decimal', '9.95', 'xs:decimal 9.95'],
    ['xs:integer', '10', 'xs:integer 10'],
    ['xs:double', 'INF', 'xs:double INF'],
    ['xs:boolean', 'false', 'xs:boolean false'],
    ['xs:token', ' a  b ', 'xs:token a b'],
    ['xs:untypedAtomic', '5', 'xs:untypedAtomic 5'],
    ['xs:hexBinary', 'ff', 'xs:hexBinary FF'],
    ['xs:time', EPOCH, 'xs:time 00:00:00Z'],
    ['xs:gYearMonth', '2024-02', 'xs:gYearMonth 2024-02'],
    ['xs:yearMonthDuration', 'P1Y2M', 'xs:yearMonthDuration P1Y2M'],
  ])('converts a value to the type %s, given %o', async (type, value, expected) => {
    const executable = compiler.compile('$v', { variables: { v: type } });
    const result = await methods.call('evaluate', executable as never, null, { variables: { v: value } });
    expect(valueText(result)).toEqual([expected]);
  });

  it.each<[string, unknown, readonly string[]]>([
    ['map(xs:string, xs:decimal)', { price: 9.95 }, ['map{xs:string price: xs:decimal 9.95}']],
    ['map(xs:string, xs:double)', { rate: 2 }, ['map{xs:string rate: xs:double 2}']],
    ['map(xs:integer, xs:string)', { 7: 'seven' }, ['map{xs:integer 7: xs:string seven}']],
    ['map(xs:date, xs:integer)', new Map([['2024-01-31', 1]]), ['map{xs:date 2024-01-31: xs:integer 1}']],
    ['map(xs:date, xs:integer)', new Map([[EPOCH, 1]]), ['map{xs:date 1970-01-01Z: xs:integer 1}']],
    ['map(xs:string, xs:date)', { due: '2024-01-31' }, ['map{xs:string due: xs:date 2024-01-31}']],
    [
      'map(xs:string, xs:short*)',
      { many: [1, 2], none: null, one: 3 },
      ['map{xs:string many: (xs:short 1, xs:short 2), xs:string none: (), xs:string one: xs:short 3}'],
    ],
    [
      'map(xs:string, map(xs:string, xs:date))',
      { book: { due: '2024-01-31' } },
      ['map{xs:string book: map{xs:string due: xs:date 2024-01-31}}'],
    ],
    [
      'map(xs:string, array(xs:decimal))',
      { prices: [[1, 2.5]] },
      ['map{xs:string prices: [xs:decimal 1, xs:decimal 2.5]}'],
    ],
    ['map(xs:string, element(book))', { book: DUNE }, ['map{xs:string book: element book}']],
    ['map(*)', {}, ['map{}']],
    [
      'map(xs:string, xs:short)*',
      [{ a: 1 }, { b: 2 }],
      ['map{xs:string a: xs:short 1}', 'map{xs:string b: xs:short 2}'],
    ],
    ['map(xs:string, xs:integer)?', undefined, []],
  ])('converts the keys and values of a map to those of %s, given %o', async (type, value, expected) => {
    const executable = compiler.compile('$v', { variables: { v: type } });
    const result = await methods.call('evaluate', executable as never, null, { variables: { v: value } });
    expect(valueText(result)).toEqual(expected);
  });

  it.each<[string, unknown, readonly string[]]>([
    ['array(xs:decimal)', [[1, 2.5, '3']], ['[xs:decimal 1, xs:decimal 2.5, xs:decimal 3]']],
    ['array(xs:date)', [['2024-01-31', EPOCH]], ['[xs:date 2024-01-31, xs:date 1970-01-01Z]']],
    ['array(xs:short*)', [[[1, 2], null, 3]], ['[(xs:short 1, xs:short 2), (), xs:short 3]']],
    ['array(array(xs:short))', [[[[1]], [[2, 3]]]], ['[[xs:short 1], [xs:short 2, xs:short 3]]']],
    [
      'array(map(xs:string, xs:short))',
      [[{ a: 1 }, new Map([['b', 2]])]],
      ['[map{xs:string a: xs:short 1}, map{xs:string b: xs:short 2}]'],
    ],
    ['array(xs:short)', [[]], ['[]']],
    ['array(xs:short)*', [[1], [2, 3]], ['[xs:short 1]', '[xs:short 2, xs:short 3]']],
    ['array(xs:short)?', null, []],
    ['array(*)', [[1, 'x']], ['[xs:integer 1, xs:string x]']],
  ])('converts the members of an array to those of %s, given %j', async (type, value, expected) => {
    const executable = compiler.compile('$v', { variables: { v: type } });
    const result = await methods.call('evaluate', executable as never, null, { variables: { v: value } });
    expect(valueText(result)).toEqual(expected);
  });

  it.each(['evaluateString', 'evaluateStrings', 'evaluateNumber', 'evaluateNumbers', 'evaluateJS'] as const)(
    'gives a whole number in full from %s',
    async (method) => {
      const executable = compiler.compile('$n + 1', { variables: ['n'] });
      const result = await methods.call(method, executable, null, { variables: { n: 1_234_567 } });
      const [value] = Array.isArray(result) ? result : [result];
      expect(String(value)).toBe('1234568');
    }
  );

  it('takes a whole number where XPath needs an integer, for a variable with no type', async () => {
    const executable = compiler.compile('1 to $n', { variables: ['n'] });
    expect(await methods.call('evaluateNumbers', executable, null, { variables: { n: 3 } })).toEqual([1, 2, 3]);
  });

  it('gives back through evaluateJS the JavaScript values of a variable, a list of lists as one sequence', async () => {
    const values = [1, 2.5, 'x', true, new Map([['a', [[1, 2]]]]), TITLE];
    const echo = compiler.compile('$v', { variables: ['v'] });
    const first = await methods.call('evaluateJS', echo, null, { variables: { v: values } });
    expect(first).toEqual([1, 2.5, 'x', true, new Map([['a', [1, 2]]]), TITLE]);
  });

  it.each([
    ['xs:integer', 'abc', 'FORG0001', 'The variable $v: "abc" is not a valid xs:integer'],
    ['xs:integer', 1.5, 'XPTY0004', 'The variable $v: 1.5 is not an integer'],
    ['xs:byte', 300, 'FORG0001', 'The variable $v: 300 is outside the range of xs:byte'],
    ['xs:decimal', Number.NaN, 'FOCA0002', 'The variable $v: NaN is not a finite number'],
    ['xs:dateTime', '2024-01-31', 'FORG0001', 'The variable $v: "2024-01-31" is not a valid xs:dateTime'],
    ['xs:QName', 'b:title', 'FONS0004', 'The variable $v: No namespace is bound to the prefix b'],
    ['xs:string', 5, 'XPTY0004', 'The variable $v must be xs:string, but was given a value of type xs:integer'],
    ['xs:boolean', 1, 'XPTY0004', 'The variable $v must be xs:boolean, but was given a value of type xs:integer'],
    ['xs:integer', true, 'XPTY0004', 'The variable $v must be xs:integer, but was given a value of type xs:boolean'],
    ['xs:integer', null, 'XPTY0004', 'The variable $v must be xs:integer, but was given 0 items'],
    ['xs:integer', { a: 1 }, 'FOTY0013', 'The variable $v: A function item cannot be atomized'],
    ['xs:integer', XdmAtomicValue.untypedAtomic('x'), 'FORG0001', 'The variable $v: "x" is not a valid xs:integer'],
    ['map(xs:string, xs:integer)', { a: 'x' }, 'FORG0001', 'The variable $v: "x" is not a valid xs:integer'],
    ['map(xs:integer, xs:integer)', { a: 1 }, 'FORG0001', 'The variable $v: "a" is not a valid xs:integer'],
    [
      'map(xs:string, xs:integer)',
      { a: null },
      'XPTY0004',
      'The variable $v must be map(xs:string, xs:integer), but was given the map',
    ],
    ['array(xs:integer)', [[1, 'x']], 'FORG0001', 'The variable $v: "x" is not a valid xs:integer'],
    ['array(xs:integer)', [1, 2], 'XPTY0004', 'The variable $v must be array(xs:integer), but was given 2 items'],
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

  it.each<[string, unknown, string]>([
    ['a symbol', Symbol('s'), 'a symbol'],
    ['a function', () => 1, 'a function'],
    ['a Set', new Set([1]), 'an instance of Set'],
    ['a URL', new URL('http://example.com/'), 'an instance of URL'],
    ['an object of no named class', Object.create(Object.create(null) as object), 'an object'],
    ['an object of a class with no name', new (class {})(), 'an object'],
    ['an invalid Date', new Date(Number.NaN), 'an invalid Date'],
    [
      'an attribute, whose name would be taken for its value',
      new Attribute('', 'id', '', 'b1', 'CDATA', true),
      'an instance of Attribute',
    ],
  ])('raises an InvalidArgumentError naming the variable for %s, wherever it is', async (_, value, described) => {
    const message = `The variable $v: ${described} has no XPath value; convert it first, as to a string`;
    const given: readonly [string, unknown][] = [
      ['xs:string', value],
      ['item()*', [1, value]],
      ['map(*)', { a: value }],
      ['array(*)', [[value]]],
    ];
    for (const [type, v] of given) {
      const executable = compiler.compile('$v', { variables: { v: type } });
      // eslint-disable-next-line no-await-in-loop -- one evaluation at a time
      await expect(methods.call('evaluate', executable as never, null, { variables: { v } })).rejects.toThrow(
        new InvalidArgumentError(message)
      );
    }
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
    expect(qname).toEqual(new QName('http://purl.org/dc/elements/1.1/', 'title', 'dc'));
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
