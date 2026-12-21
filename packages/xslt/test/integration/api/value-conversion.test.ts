import { type XsltApi, test } from '@test/helpers/fixtures';
import { documentElement, parse, stylesheet } from '@test/helpers/transform';
import { valueText } from '@test/helpers/values';
import { describe, expect } from 'vitest';
import { Decimal, Duration, XdmArray, XdmAtomicValue, XdmValue, XMLGregorianCalendar, XS } from '@exemplarjs/xdm';
import { QName } from '@exemplarjs/xml';
import type { Converters } from '@exemplarjs/xpath';
import { InvalidArgumentError, itemsToJS, type TransformOptions, XsltCompiler, XsltException } from '@/index';

/** Compiles declarations as a test's mode does, with the static parameters given. */
const compile = (api: XsltApi, declarations: string, staticParameters: Readonly<Record<string, unknown>> = {}) =>
  api.compile(new XsltCompiler({ staticParameters, listener: {} }), stylesheet(declarations));

/** The `as` attribute of a declared type, none for undefined. */
const asAttribute = (type: string | undefined) => (type === undefined ? '' : `as="${type}"`);

/** Where a caller binds a JavaScript value: what an error calls it there, and what the stylesheet binds it as, for a declared type or none. */
interface Binding {
  readonly name: string;
  readonly role: string;
  /** The code of a value the type does not accept, where it is not the conversion's own. */
  readonly code?: string;
  bind(api: XsltApi, type: string | undefined, value: unknown): Promise<XdmValue>;
}

/** A template, `main`, that returns `$v`. */
const ECHO_TEMPLATE = '<xsl:template name="main"><xsl:sequence select="$v"/></xsl:template>';

/** Calls the template `main` of a stylesheet, silent about its errors. */
async function callMainTemplate(
  api: XsltApi,
  declarations: string,
  options: TransformOptions,
  staticParameters?: Readonly<Record<string, unknown>>
): Promise<XdmValue> {
  return api.callTemplate(await compile(api, declarations, staticParameters), 'main', { listener: {}, ...options });
}

/** Every binding a caller of the API gives a value to. */
const BINDINGS: readonly Binding[] = [
  {
    name: 'a stylesheet parameter',
    role: 'The parameter $v',
    code: 'XTTE0590',
    bind: (api, type, v) =>
      callMainTemplate(api, `<xsl:param name="v" ${asAttribute(type)}/>${ECHO_TEMPLATE}`, { parameters: { v } }),
  },
  {
    name: 'a static parameter',
    role: 'The parameter $v',
    code: 'XTTE0590',
    bind: (api, type, v) =>
      callMainTemplate(api, `<xsl:param name="v" static="yes" ${asAttribute(type)}/>${ECHO_TEMPLATE}`, {}, { v }),
  },
  {
    name: 'a template parameter',
    role: 'The parameter $v',
    code: 'XTTE0590',
    bind: (api, type, v) =>
      callMainTemplate(
        api,
        `<xsl:template name="main"><xsl:param name="v" ${asAttribute(type)}/><xsl:sequence select="$v"/></xsl:template>`,
        { templateParameters: { v } }
      ),
  },
  {
    name: 'a tunnel parameter',
    role: 'The parameter $v',
    code: 'XTTE0590',
    bind: (api, type, v) =>
      callMainTemplate(
        api,
        `<xsl:template name="main"><xsl:call-template name="inner"/></xsl:template>
         <xsl:template name="inner"><xsl:param name="v" tunnel="yes" ${asAttribute(type)}/><xsl:sequence select="$v"/></xsl:template>`,
        { tunnelParameters: { v } }
      ),
  },
  {
    name: 'an argument of callFunction',
    role: 'Argument 1 of Q{urn:f}echo',
    bind: async (api, type, value) => {
      const declarations = `<xsl:function name="f:echo" visibility="public"><xsl:param name="v" ${asAttribute(type)}/><xsl:sequence select="$v"/></xsl:function>`;
      return api.callFunction(await compile(api, declarations), 'Q{urn:f}echo', [value], { listener: {} });
    },
  },
  {
    name: 'the result of an external function',
    role: 'The result of echo()',
    bind: (api, type, value) =>
      callMainTemplate(
        api,
        `<xsl:function name="f:echo" ${asAttribute(type)} exemplar:external="yes"/>
         <xsl:template name="main"><xsl:sequence select="f:echo()"/></xsl:template>`,
        { externalFunctions: { 'Q{urn:f}echo': () => api.toCallbackResult(value) } }
      ),
  },
];

const BOOK = documentElement('<book id="b1"/>');
const EPOCH = new Date(0);
const TITLE = new QName('urn:books', 'title', 'b');

describe.each(BINDINGS)('a JavaScript value bound to $name', ({ role, code: bindingCode, bind }) => {
  test.for<[string, unknown, readonly string[]]>([
    ['a whole number', 1_234_567, ['xs:integer 1234567']],
    ['a negative whole number', -3, ['xs:integer -3']],
    ['a whole number too large to be held exactly', 2 ** 53, ['xs:double 9.007199254740992E15']],
    ['negative zero', -0, ['xs:double -0']],
    ['a number with a fraction', 0.5, ['xs:double 0.5']],
    ['NaN', Number.NaN, ['xs:double NaN']],
    ['a bigint', 10n ** 20n, ['xs:integer 100000000000000000000']],
    ['a string', '10', ['xs:string 10']],
    ['an empty string', '', ['xs:string ']],
    ['a boolean', false, ['xs:boolean false']],
    ['a Date', EPOCH, ['xs:dateTime 1970-01-01T00:00:00Z']],
    ['bytes', new Uint8Array([1, 2]), ['xs:base64Binary AQI=']],
    ['a QName', TITLE, ['xs:QName b:title']],
    ['a calendar value', XMLGregorianCalendar.fromDate(EPOCH), ['xs:dateTime 1970-01-01T00:00:00Z']],
    ['a duration', Duration.parse('PT1H', XS.dayTimeDuration), ['xs:dayTimeDuration PT1H']],
    ['null', null, []],
    ['undefined', undefined, []],
    ['a list', [1, 'x', null, true], ['xs:integer 1', 'xs:string x', 'xs:boolean true']],
    ['a list in a list', [[1, 2.5]], ['[xs:integer 1, xs:double 2.5]']],
    [
      'a plain object',
      { a: 1, b: [2, 3] },
      ['map{xs:string a: xs:integer 1, xs:string b: (xs:integer 2, xs:integer 3)}'],
    ],
    ['a Map', new Map([[1, 'x']]), ['map{xs:integer 1: xs:string x}']],
    ['a node', BOOK, ['element book']],
    ['an atomic value', XdmAtomicValue.decimal(Decimal.of(5n)), ['xs:decimal 5']],
    ['an XDM array', XdmArray.of([[XdmAtomicValue.integer(1)]]), ['[xs:integer 1]']],
    ['a sequence', XdmValue.of(XdmAtomicValue.integer(1), BOOK), ['xs:integer 1', 'element book']],
  ])('is of its own type where none is declared: %s', async ([_, value, expected], { api }) => {
    expect(valueText(await bind(api, undefined, value))).toEqual(expected);
  });

  test.for<[string, unknown, string]>([
    ['xs:integer', 10, 'xs:integer 10'],
    ['xs:integer', 10n, 'xs:integer 10'],
    ['xs:integer', '10', 'xs:integer 10'],
    ['xs:unsignedByte', 255, 'xs:unsignedByte 255'],
    ['xs:decimal', 9.95, 'xs:decimal 9.95'],
    ['xs:decimal', '9.95', 'xs:decimal 9.95'],
    ['xs:double', 5, 'xs:double 5'],
    ['xs:double', 'INF', 'xs:double INF'],
    ['xs:float', 0.5, 'xs:float 0.5'],
    ['xs:numeric', 5, 'xs:integer 5'],
    ['item()', 5, 'xs:integer 5'],
    ['xs:boolean', true, 'xs:boolean true'],
    ['xs:boolean', 'false', 'xs:boolean false'],
    ['xs:string', 'a', 'xs:string a'],
    ['xs:token', ' a  b ', 'xs:token a b'],
    ['xs:anyURI', 'http://example.com/', 'xs:anyURI http://example.com/'],
    ['xs:untypedAtomic', '5', 'xs:untypedAtomic 5'],
    ['xs:date', '2024-05-01', 'xs:date 2024-05-01'],
    ['xs:date', EPOCH, 'xs:date 1970-01-01Z'],
    ['xs:dateTime', EPOCH, 'xs:dateTime 1970-01-01T00:00:00Z'],
    ['xs:time', EPOCH, 'xs:time 00:00:00Z'],
    ['xs:gYearMonth', '2024-02', 'xs:gYearMonth 2024-02'],
    ['xs:dayTimeDuration', 'PT1H', 'xs:dayTimeDuration PT1H'],
    ['xs:hexBinary', new Uint8Array([1, 255]), 'xs:hexBinary 01FF'],
    ['xs:QName', TITLE, 'xs:QName b:title'],
    ['element(book)', BOOK, 'element book'],
  ])('is converted to the type %s, given %o', async ([type, value, expected], { api }) => {
    expect(valueText(await bind(api, type, value))).toEqual([expected]);
  });

  test.for<[string, unknown, readonly string[]]>([
    ['xs:integer?', null, []],
    ['xs:integer*', [], []],
    ['xs:integer*', 1, ['xs:integer 1']],
    ['xs:decimal*', [1, 2.5, '3'], ['xs:decimal 1', 'xs:decimal 2.5', 'xs:decimal 3']],
    ['xs:date+', ['2024-05-01', EPOCH], ['xs:date 2024-05-01', 'xs:date 1970-01-01Z']],
    ['element()*', [BOOK, BOOK], ['element book', 'element book']],
    ['empty-sequence()', null, []],
  ])('is converted item by item to the type %s, given %o', async ([type, value, expected], { api }) => {
    expect(valueText(await bind(api, type, value))).toEqual(expected);
  });

  test.for<[string, unknown, readonly string[]]>([
    ['map(xs:string, xs:decimal)', { price: 9.95 }, ['map{xs:string price: xs:decimal 9.95}']],
    ['map(xs:string, xs:double)', { rate: 2 }, ['map{xs:string rate: xs:double 2}']],
    ['map(xs:integer, xs:string)', { 7: 'seven' }, ['map{xs:integer 7: xs:string seven}']],
    ['map(xs:date, xs:integer)', new Map([['2024-05-01', 1]]), ['map{xs:date 2024-05-01: xs:integer 1}']],
    ['map(xs:date, xs:integer)', new Map([[EPOCH, 1]]), ['map{xs:date 1970-01-01Z: xs:integer 1}']],
    [
      'map(xs:string, xs:short*)',
      { many: [1, 2], none: null, one: 3 },
      ['map{xs:string many: (xs:short 1, xs:short 2), xs:string none: (), xs:string one: xs:short 3}'],
    ],
    [
      'map(xs:string, map(xs:string, xs:date))',
      { book: { due: '2024-05-01' } },
      ['map{xs:string book: map{xs:string due: xs:date 2024-05-01}}'],
    ],
    [
      'map(xs:string, array(xs:decimal))',
      { prices: [[1, 2.5]] },
      ['map{xs:string prices: [xs:decimal 1, xs:decimal 2.5]}'],
    ],
    ['map(xs:string, element())', { book: BOOK }, ['map{xs:string book: element book}']],
    ['map(*)', {}, ['map{}']],
    [
      'map(xs:string, xs:short)*',
      [{ a: 1 }, { b: 2 }],
      ['map{xs:string a: xs:short 1}', 'map{xs:string b: xs:short 2}'],
    ],
    ['map(*)?', undefined, []],
  ])(
    'has the keys and values of a map converted to those of %s, given %o',
    async ([type, value, expected], { api }) => {
      expect(valueText(await bind(api, type, value))).toEqual(expected);
    }
  );

  test.for<[string, unknown, readonly string[]]>([
    ['array(xs:decimal)', [[1, 2.5, '3']], ['[xs:decimal 1, xs:decimal 2.5, xs:decimal 3]']],
    ['array(xs:date)', [['2024-05-01', EPOCH]], ['[xs:date 2024-05-01, xs:date 1970-01-01Z]']],
    ['array(xs:short*)', [[[1, 2], null, 3]], ['[(xs:short 1, xs:short 2), (), xs:short 3]']],
    ['array(array(xs:short))', [[[[1]], [[2, 3]]]], ['[[xs:short 1], [xs:short 2, xs:short 3]]']],
    [
      'array(map(xs:string, xs:short))',
      [[{ a: 1 }, new Map([['b', 2]])]],
      ['[map{xs:string a: xs:short 1}, map{xs:string b: xs:short 2}]'],
    ],
    ['array(xs:short)', [[]], ['[]']],
    ['array(xs:short)*', [[1], [2, 3]], ['[xs:short 1]', '[xs:short 2, xs:short 3]']],
    ['array(*)', [[1, 'x']], ['[xs:integer 1, xs:string x]']],
    ['array(*)?', null, []],
  ])('has the members of an array converted to those of %s, given %j', async ([type, value, expected], { api }) => {
    expect(valueText(await bind(api, type, value))).toEqual(expected);
  });

  test.for<[string, unknown, string, string]>([
    ['xs:integer', 'two', 'FORG0001', ': "two" is not a valid xs:integer'],
    ['xs:integer', 10.5, 'XPTY0004', ': 10.5 is not an integer'],
    ['xs:byte', 300, 'FORG0001', ': 300 is outside the range of xs:byte'],
    ['xs:decimal', Number.NaN, 'FOCA0002', ': NaN is not a finite number'],
    ['xs:date', 'tomorrow', 'FORG0001', ': "tomorrow" is not a valid xs:date'],
    ['xs:QName', 'b:title', 'FONS0004', ': No namespace is bound to the prefix b'],
    ['xs:string', 5, 'XPTY0004', ' must be xs:string, but was given a value of type xs:integer'],
    ['xs:boolean', 1, 'XPTY0004', ' must be xs:boolean, but was given a value of type xs:integer'],
    ['xs:integer', null, 'XPTY0004', ' must be xs:integer, but was given 0 items'],
    ['xs:integer', [1, 2], 'XPTY0004', ' must be xs:integer, but was given 2 items'],
    ['xs:integer+', [], 'XPTY0004', ' must be xs:integer+, but was given 0 items'],
    ['element()', '<a/>', 'XPTY0004', ' must be element(), but was given a value of type xs:string'],
    ['xs:integer', { a: 1 }, 'FOTY0013', ': A function item cannot be atomized'],
    ['xs:integer', new Map([['a', 1]]), 'FOTY0013', ': A function item cannot be atomized'],
    ['xs:integer', parse('<a>x</a>'), 'FORG0001', ': "x" is not a valid xs:integer'],
    ['xs:integer', XdmAtomicValue.untypedAtomic('x'), 'FORG0001', ': "x" is not a valid xs:integer'],
    ['map(xs:string, xs:integer)', { a: 'x' }, 'FORG0001', ': "x" is not a valid xs:integer'],
    ['map(xs:integer, xs:integer)', { a: 1 }, 'FORG0001', ': "a" is not a valid xs:integer'],
    [
      'map(xs:string, xs:integer)',
      { a: null },
      'XPTY0004',
      ' must be map(xs:string, xs:integer), but was given the map',
    ],
    ['array(xs:integer)', [[1, 'x']], 'FORG0001', ': "x" is not a valid xs:integer'],
    ['array(xs:integer)', [1, 2], 'XPTY0004', ' must be array(xs:integer), but was given 2 items'],
  ])(
    'is refused, by name, where the type %s does not accept %o',
    async ([type, value, conversionCode, problem], { api }) => {
      const failure: unknown = await bind(api, type, value).catch((error: unknown) => error);
      expect(failure).toBeInstanceOf(XsltException);
      expect(failure).toMatchObject({ code: bindingCode ?? conversionCode, description: `${role}${problem}` });
    }
  );

  test.for<[string, unknown]>([
    ['an instance of Set', new Set([1])],
    ['an instance of URL', new URL('http://example.com/')],
    ['a symbol', Symbol('s')],
    ['a function', () => 1],
    ['an invalid Date', new Date(Number.NaN)],
  ])(
    'is refused, by name, when it has no XPath value, wherever it is: %s',
    async ([valueDescription, value], { api }) => {
      const message = `${role}: ${valueDescription} has no XPath value; convert it first, as to a string`;
      // What an external function gives is an error of the run (XSLT XTDE1420); any other value is the caller's own.
      const expected = role.startsWith('The result')
        ? { name: 'XsltException', code: 'XTDE1420', description: message }
        : { name: InvalidArgumentError.name, message };
      for (const boundValue of [value, [1, value], { a: value }, [[value]]]) {
        // eslint-disable-next-line no-await-in-loop -- one run at a time
        const failure: unknown = await bind(api, undefined, boundValue).catch((error: unknown) => error);
        expect(failure).toMatchObject(expected);
      }
    }
  );
});

describe('a whole number given for a parameter with no declared type', () => {
  test.for(['1.0', '2.0', '3.0'])('is output without an exponent, in version %s', async (version, { api }) => {
    const text = `<xsl:stylesheet version="${version}" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <xsl:output omit-xml-declaration="yes"/><xsl:param name="id"/>
      <xsl:template name="link"><a href="/orders/{$id}"><xsl:value-of select="$id"/></a></xsl:template></xsl:stylesheet>`;
    const executable = await api.compile(new XsltCompiler(), text);
    const options = { initialTemplate: 'link', parameters: { id: 1_234_567 } };
    expect(await api.transform(executable, undefined, options)).toBe('<a href="/orders/1234567">1234567</a>');
  });
});

/** An amount of money in cents, a class only the converters know. */
class Money {
  readonly cents: number;

  constructor(cents: number) {
    this.cents = cents;
  }
}

describe("the compiler's converters", () => {
  const CONVERTERS: Converters = {
    'xs:decimal': {
      toJS: ({ value }) => new Money(Number(String(value)) * 100),
      fromJS: (value) =>
        value instanceof Money ? XdmAtomicValue.decimal(Decimal.fromNumber(value.cents / 100)) : undefined,
    },
  };
  const HALF = new Money(50);
  const compiler = new XsltCompiler({ converters: CONVERTERS, staticParameters: { s: HALF } });

  test('convert parameters of every kind, and leave other values to the default', async ({ api }) => {
    const declarations = `<xsl:param name="s" static="yes"/><xsl:param name="p"/><xsl:param name="n"/>
      <xsl:template name="main"><xsl:param name="t"/><xsl:call-template name="inner"><xsl:with-param name="t" select="$t"/></xsl:call-template></xsl:template>
      <xsl:template name="inner"><xsl:param name="t"/><xsl:param name="u" tunnel="yes" as="xs:decimal"/>
        <xsl:sequence select="$s, $p, $n, $t, $u"/></xsl:template>`;
    const executable = await api.compile(compiler, stylesheet(declarations));
    const result = await api.callTemplate(executable, 'main', {
      parameters: { p: new Money(150), n: 2 },
      templateParameters: { t: new Money(250) },
      tunnelParameters: { u: new Money(350) },
    });
    expect(valueText(result)).toEqual([
      'xs:decimal 0.5',
      'xs:decimal 1.5',
      'xs:integer 2',
      'xs:decimal 2.5',
      'xs:decimal 3.5',
    ]);
  });

  test('convert the arguments of callFunction, and both ways for an external function', async ({ api }) => {
    const given: unknown[] = [];
    const declarations = `<xsl:function name="f:double" as="xs:decimal" exemplar:external="yes"><xsl:param name="m" as="xs:decimal"/></xsl:function>
      <xsl:function name="f:run" visibility="public"><xsl:param name="m"/><xsl:sequence select="f:double($m)"/></xsl:function>`;
    const executable = await api.compile(compiler, stylesheet(declarations));
    const double = (money: Money) => {
      given.push(money);
      return api.toCallbackResult(new Money(money.cents * 2));
    };
    const result = await api.callFunction(executable, 'Q{urn:f}run', [HALF], {
      externalFunctions: { 'Q{urn:f}double': double },
    });
    expect(given).toEqual([HALF]);
    expect(valueText(result)).toEqual(['xs:decimal 1']);
    expect(itemsToJS(result, CONVERTERS)).toEqual([new Money(100)]);
  });
});

describe('external function arguments', () => {
  /** What a function is given for an argument, its parameter of the type given. */
  async function externalArgument(api: XsltApi, type: string, argument: string): Promise<unknown> {
    let recorded: unknown;
    const declarations = `<xsl:function name="f:record" exemplar:external="yes"><xsl:param name="v" as="${type}"/></xsl:function>
      <xsl:template name="main"><xsl:sequence select="f:record(${argument})"/></xsl:template>`;
    const record = (value: unknown) => {
      recorded = value;
      return api.toCallbackResult(null);
    };
    await callMainTemplate(api, declarations, { externalFunctions: { 'Q{urn:f}record': record } });
    return recorded;
  }

  test.for<[string, string, unknown]>([
    ['xs:integer', '5', 5],
    ['xs:decimal', '1.5', 1.5],
    ['xs:double', '1.5e0', 1.5],
    ['xs:boolean', 'true()', true],
    ['xs:string', "'a'", 'a'],
    ['xs:integer?', '()', undefined],
    ['xs:integer*', '1', [1]],
    ['xs:integer*', '()', []],
    ['xs:QName', "QName('urn:books', 'b:title')", TITLE],
    ['xs:hexBinary', "xs:hexBinary('01FF')", new Uint8Array([1, 255])],
    ['xs:dateTime', "xs:dateTime('1970-01-01T00:00:00Z')", XMLGregorianCalendar.fromDate(EPOCH)],
    [
      'map(xs:string, xs:integer*)',
      "map { 'a': (1, 2), 'b': 3, 'c': () }",
      new Map<string, unknown>([
        ['a', [1, 2]],
        ['b', 3],
        ['c', null],
      ]),
    ],
    ['array(*)', "[1, ('a', 'b'), [2]]", [1, ['a', 'b'], [2]]],
    ['array(xs:integer)*', '[1], [2, 3]', [[1], [2, 3]]],
  ])('are JavaScript values: %s from %s', async ([type, argument, expected], { api }) => {
    expect(
      await externalArgument(api, type, argument.includes(', [') && type.endsWith('*') ? `(${argument})` : argument)
    ).toEqual(expected);
  });

  test.for<[string, string, string]>([
    [
      'xs:integer',
      '12345678901234567890',
      '12345678901234567890 is too large for a JavaScript number; use a converter to bigint',
    ],
    [
      'xs:decimal*',
      '(1, 12345678901234567890.5)',
      '12345678901234567890.5 is too large for a JavaScript number; use a converter',
    ],
    [
      'map(*)',
      "map { 'id': 12345678901234567890 }",
      '12345678901234567890 is too large for a JavaScript number; use a converter to bigint',
    ],
  ])(
    'raise XTDE1420, by position, for a number JavaScript cannot hold: %s from %s',
    async ([type, argument, reason], { api }) => {
      const failure: unknown = await externalArgument(api, type, argument).catch((error: unknown) => error);
      expect(failure).toMatchObject({
        name: 'XsltException',
        code: 'XTDE1420',
        description: `Argument 1 of record(): ${reason}`,
        cause: expect.any(RangeError) as RangeError,
      });
    }
  );
});

describe('JavaScript values round-tripped through a run', () => {
  test('are equal after itemsToJS, at every binding', async ({ api }) => {
    const values = [1, 2.5, 'x', true, new Map([['a', [1, 2]]]), new Uint8Array([1]), TITLE];
    for (const { bind } of BINDINGS) {
      // eslint-disable-next-line no-await-in-loop -- one run at a time
      expect(itemsToJS(await bind(api, undefined, values))).toEqual(values);
    }
  });
});
