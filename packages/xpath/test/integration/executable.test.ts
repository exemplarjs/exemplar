import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XMLGregorianCalendar } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { PromiseNotAwaitedError, XPathCompiler, XPathException } from '@/index';
import { BOOKS, FEED_URI, fixtureOptions, fixtureResolver, fixtureResources, TEMPORAL } from './fixtures.ts';
import { type AnyExecutable, METHODS } from './methods.ts';
import { COMPILER_OPTIONS, valueText } from './regimes.ts';

const compiler = new XPathCompiler(COMPILER_OPTIONS);

/** An expression compiled with variables declared by name alone. */
function compile(expression: string, ...variables: string[]): AnyExecutable {
  return compiler.compile(expression, { variables });
}

/** The fields of an XPathException a test checks. */
function fieldsOf(error: unknown): unknown {
  if (!(error instanceof XPathException)) return error;
  return { code: error.code, description: error.description, offset: error.offset, position: error.position };
}

describe.each(METHODS)('XPathExecutable, $name', (methods) => {
  it('evaluates to exact values, the same each time it runs', async () => {
    const executable = compile('//book[@year > $after]/@id, count(//book), 12.50 * 2, xs:date("2024-02-29")', 'after');
    const expected = ['attribute id "b1"', 'attribute id "b3"', 'xs:integer 3', 'xs:decimal 25', 'xs:date 2024-02-29'];
    for (const after of [1900, '1900']) {
      const value = await methods.call('evaluate', executable, BOOKS, { variables: { after } });
      expect(valueText(value)).toEqual(expected);
      expect(value[2]).toEqual(XdmAtomicValue.integer(3n));
    }
  });

  it('selects nodes', async () => {
    const books = await methods.call('selectNodes', compile('//book[ref]'), BOOKS);
    expect(books.map((book) => [book.localName, book.stringValue])).toEqual([['book', 'MomoMichael Ende9.99fantasy']]);
  });

  it.each([
    ['//book, 1', 'a value of type xs:integer'],
    ['//book, map {}', 'a map'],
    ['//book, []', 'an array'],
    ['//book, true#0', 'a function'],
  ])('raises XPTY0004 for nodes selected from %s', async (expression, other) => {
    await expect(methods.call('selectNodes', compile(expression), BOOKS)).rejects.toSatisfy(
      (error) =>
        error instanceof XPathException &&
        error.code === 'XPTY0004' &&
        error.description === `selectNodes needs nodes; the result holds ${other}`
    );
  });

  it.each([
    ['(//dc:title)[1]', 'Dune'],
    ['string(//book[2]/@id)', 'b2'],
    ["doc('feed.xml')//atom:entry[1]/atom:title", 'One'],
    ['//magazine', ''],
    ['()', ''],
  ])('gives the one string of %s', async (expression, expected) => {
    expect(await methods.call('evaluateString', compile(expression), BOOKS)).toBe(expected);
  });

  it('raises XPTY0004 for the string of several items', async () => {
    const error = await methods.call('evaluateString', compile('//book/@id'), BOOKS).catch((error_) => error_);
    expect(fieldsOf(error)).toEqual({
      code: 'XPTY0004',
      description: 'evaluateString needs one item; the result has 3',
      offset: undefined,
      position: undefined,
    });
  });

  it('gives each string', async () => {
    const executable = compile("//book/@id, doc('feed.xml')//atom:title, 1.50");
    expect(await methods.call('evaluateStrings', executable, BOOKS)).toEqual([
      'b1',
      'b2',
      'b3',
      'News',
      'One',
      'Two',
      '1.5',
    ]);
  });

  it('gives numbers as fn:number does', async () => {
    expect(await methods.call('evaluateNumber', compile('(//price)[1]'), BOOKS)).toBe(12.5);
    expect(await methods.call('evaluateNumber', compile('()'), BOOKS)).toBeNaN();
    expect(await methods.call('evaluateNumbers', compile("//@year, 'x', 2.5"), BOOKS)).toEqual([
      1965,
      1815,
      1973,
      Number.NaN,
      2.5,
    ]);
    const error = await methods.call('evaluateNumber', compile('(1, 2)'), BOOKS).catch((error_) => error_);
    expect(fieldsOf(error)).toMatchObject({
      code: 'XPTY0004',
      description: 'evaluateNumber needs one item; the result has 2',
    });
  });

  it.each([
    ['evaluateNumber', "xs:integer('9007199254740993')", '9007199254740993'],
    ['evaluateNumbers', "xs:decimal('100000000000000000000.5')", '100000000000000000000.5'],
  ] as const)(
    'raises a RangeError from %s for a number too large to hold exactly',
    async (method, expression, text) => {
      await expect(methods.call(method, compile(expression), BOOKS)).rejects.toThrow(
        new RangeError(`${text} is too large for a JavaScript number; use evaluate() for the exact value`)
      );
    }
  );

  it('gives the effective boolean value', async () => {
    expect(await methods.call('evaluateBoolean', compile('//magazine'), BOOKS)).toBe(false);
    expect(await methods.call('evaluateBoolean', compile("doc('feed.xml')//atom:entry"), BOOKS)).toBe(true);
    const error = await methods.call('evaluateBoolean', compile('(1, 2)'), BOOKS).catch((error_) => error_);
    expect(fieldsOf(error)).toMatchObject({ code: 'FORG0006' });
  });

  it('gives JavaScript values', async () => {
    const executable = compile("(1, 'a', true(), 0.5, map {'k': (1, 2)}, [1, ()], //book[1])");
    expect(await methods.call('evaluateJS', executable, BOOKS)).toEqual([
      1,
      'a',
      true,
      0.5,
      new Map([['k', [1, 2]]]),
      [1, null],
      compile('//book[1]').selectNodes(BOOKS, { ...fixtureOptions(false), variables: {} })[0],
    ]);
  });

  it('reads each resource once, the ones it names as literals first when it waits', async () => {
    const uriResolver = fixtureResolver(methods.promised);
    const executable = compile("for $name in ('feed', 'feed') return doc($name || '.xml'), doc('feed.xml')");
    const resources = { ...fixtureResources(methods.promised), uriResolver };
    expect(await methods.call('evaluateStrings', executable, null, { resources })).toEqual([
      'NewsOneTwo',
      'NewsOneTwo',
      'NewsOneTwo',
    ]);
    expect(uriResolver.asked).toEqual([FEED_URI]);
  });

  it('raises an InvalidArgumentError for a variable it does not declare', async () => {
    const executable = compile('$a', 'a');
    await expect(methods.call('evaluate', executable, null, { variables: { a: 1, b: 2 } })).rejects.toThrow(
      new InvalidArgumentError('The variable $b is not declared')
    );
  });

  it.each([
    ['1 idiv 0', 'FOAR0001', 'Integer division by zero'],
    ["xs:integer('x')", 'FORG0001', '"x" is not a valid xs:integer'],
  ])(
    'raises the error %s raises running as an XPathException with no place in the text',
    async (expression, code, description) => {
      const error = await methods.call('evaluate', compile(expression), null).catch((error_) => error_);
      expect(fieldsOf(error)).toEqual({ code, description, offset: undefined, position: undefined });
    }
  );

  it('runs at the moment and in the timezone it is given, or at the moment it starts', async () => {
    const executable = compile('current-dateTime(), implicit-timezone()');
    const east = await methods.call('evaluate', executable, null, { temporal: TEMPORAL });
    expect(valueText(east)).toEqual(['xs:dateTimeStamp 2026-11-28T11:15:30.25+01:00', 'xs:dayTimeDuration PT1H']);
    const west = { currentDateTime: TEMPORAL.currentDateTime, implicitTimezone: -300 };
    expect(valueText(await methods.call('evaluate', executable, null, { temporal: west }))).toEqual([
      'xs:dateTimeStamp 2026-11-28T05:15:30.25-05:00',
      'xs:dayTimeDuration -PT5H',
    ]);
    await expect(
      methods.call('evaluate', executable, null, { temporal: { implicitTimezone: '+15:00' } })
    ).rejects.toThrow(new RangeError('+15:00 is not a timezone from -14:00 to +14:00'));
    // With no moment given, the evaluation runs at the moment it starts.
    const before = Date.now();
    const [now] = await methods.call('evaluateJS', compile('current-dateTime()'), null, { temporal: {} });
    expect((now as XMLGregorianCalendar<'dateTime'>).toDate().getTime()).toBeGreaterThanOrEqual(before);
    expect((now as XMLGregorianCalendar<'dateTime'>).toDate().getTime()).toBeLessThanOrEqual(Date.now());
  });
});

describe('XPathExecutable, synchronous methods only', () => {
  it('selects the items one at a time', () => {
    const items = compile('//book/@id ! string()').select(BOOKS, { ...fixtureOptions(false), variables: {} });
    expect([...items].map((item) => valueText([item])[0])).toEqual(['xs:string b1', 'xs:string b2', 'xs:string b3']);
  });

  it.each([
    'evaluate',
    'selectNodes',
    'evaluateString',
    'evaluateStrings',
    'evaluateNumber',
    'evaluateNumbers',
    'evaluateBoolean',
    'evaluateJS',
  ] as const)('raises a PromiseNotAwaitedError from %s for a resolver that answers with a promise', (method) => {
    const executable = compile("doc('feed.xml')");
    expect(() => executable[method](null, { ...fixtureOptions(true), variables: {} })).toThrow(PromiseNotAwaitedError);
  });
});
