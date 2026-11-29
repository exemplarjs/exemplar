import { describe, expect, it } from 'vitest';
import { type XdmAtomicValue, XdmMap } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { ALL_GROUPS } from '@/groups';
import { formattingFunctions } from '@/groups/formatting';
import { higherOrderFunctions } from '@/groups/higher-order';
import { regexFunctions } from '@/groups/regex';
import { XPathCompiler, type XPathCompilerOptions, XPathException } from '@/index';
import { defineFunction, stringResult } from '@/internal';
import { XPathCompiler as LeanXPathCompiler } from '@/lean';
import { BOOKS, FEED_URI, fixtureOptions, parse, FEED_XML } from './fixtures.ts';
import { valueText } from './regimes.ts';

/** A compiler of either kind, made with the options given. */
interface CompilerKind {
  readonly name: string;
  create(options?: XPathCompilerOptions): XPathCompiler;
}

/** The full compiler, and the lean one given every group: whatever the options, they compile alike. */
const KINDS: readonly CompilerKind[] = [
  { name: 'full compiler', create: (options = {}) => new XPathCompiler(options) },
  {
    name: 'lean compiler given every group',
    create: (options = {}) =>
      new LeanXPathCompiler({ ...options, functions: [...ALL_GROUPS, ...(options.functions ?? [])] }),
  },
];

/** The feed, its default namespace Atom's. */
const FEED = parse(FEED_XML, FEED_URI);

/** Evaluates an expression with the fixtures' clock and resources, giving its items as a test reads them. */
function run(compiler: XPathCompiler, expression: string, contextItem = BOOKS): string[] {
  return valueText(compiler.compile(expression).evaluate(contextItem, { ...fixtureOptions(false), variables: {} }));
}

/** The fields of the XPathException compiling an expression raises. */
function staticError(compiler: XPathCompiler, expression: string): unknown {
  try {
    compiler.compile(expression);
  } catch (error) {
    if (!(error instanceof XPathException)) throw error;
    return { code: error.code, description: error.description, offset: error.offset, position: error.position };
  }
  throw new Error(`${expression} compiled`);
}

/** A group whose `fn:transform` replaces the compiler's own, which raises FOXT0004. */
const TRANSFORM_GROUP = {
  name: 'transform',
  functions: [defineFunction('fn:transform($options as map(*)) as map(*)', () => [XdmMap.of([])])],
};

/** A group of one function in an application's namespace. */
const APP_GROUP = {
  name: 'app',
  functions: [
    defineFunction('fn:shout($text as xs:string) as xs:string', ([text]) =>
      stringResult(`${String((text?.[0] as XdmAtomicValue | undefined)?.value)}!`)
    ),
  ],
};

describe.each(KINDS)('$name', (kind) => {
  it('binds the standard prefixes and the ones it is given, and an unprefixed element name to its default namespace', () => {
    const compiler = kind.create({ namespaces: { a: 'http://www.w3.org/2005/Atom' } });
    expect(run(compiler, 'a:feed/a:title/string(), xs:integer(1), fn:true(), math:pi() > 3', FEED)).toEqual([
      'xs:string News',
      'xs:integer 1',
      'xs:boolean true',
      'xs:boolean true',
    ]);
    const atom = kind.create({ defaultElementNamespace: 'http://www.w3.org/2005/Atom' });
    expect(run(atom, 'feed/entry/title/string()', FEED)).toEqual(['xs:string One', 'xs:string Two']);
    expect(run(kind.create(), 'count(feed/entry)', FEED)).toEqual(['xs:integer 0']);
  });

  it('resolves relative URIs against its base URI', () => {
    const compiler = kind.create({ baseURI: 'http://example.com/data/' });
    expect(run(compiler, "static-base-uri(), resolve-uri('x.xml'), doc('feed.xml')/*/local-name()")).toEqual([
      'xs:anyURI http://example.com/data/',
      'xs:anyURI http://example.com/data/x.xml',
      'xs:string feed',
    ]);
    expect(run(kind.create(), 'static-base-uri()')).toEqual([]);
  });

  it('compares and sorts strings by its default collation where an expression names none', () => {
    const primary = kind.create({ defaultCollation: 'http://www.w3.org/2013/collation/UCA?strength=primary' });
    expect(run(primary, "'a' = 'Á', compare('a', 'A'), sort(('b', 'A', 'a')), default-collation()")).toEqual([
      'xs:boolean true',
      'xs:integer 0',
      'xs:string A',
      'xs:string a',
      'xs:string b',
      'xs:string http://www.w3.org/2013/collation/UCA?strength=primary',
    ]);
    expect(() => kind.create({ defaultCollation: 'urn:nope' })).toThrow(expect.objectContaining({ code: 'FOCH0002' }));
  });

  it('compiles in XPath 1.0 compatibility mode when asked', () => {
    const compatible = kind.create({ xpath10Compatible: true });
    expect(run(compatible, "'1' + 1, substring(//@id, 2), //@year = '1815', 1 div 0")).toEqual([
      'xs:double 2',
      'xs:string 1',
      'xs:boolean true',
      'xs:double INF',
    ]);
    expect(() => run(kind.create(), "'1' + 1")).toThrow(expect.objectContaining({ code: 'XPTY0004' }));
  });

  it('has the default and named decimal formats it is given, which format-number reads', () => {
    const compiler = kind.create({
      decimalFormat: { decimalSeparator: ',', groupingSeparator: '.' },
      decimalFormats: {
        plain: {},
        'Q{urn:app}fancy': { zeroDigit: '٠', minusSign: '−', infinity: '∞', notANumber: '?' },
      },
      namespaces: { app: 'urn:app' },
    });
    expect(
      run(
        compiler,
        "format-number(1234.5, '#.##0,0'), format-number(1234.5, '#,##0.0', 'plain'), format-number(-12, '٠٠', 'app:fancy'), format-number(1 div 0e0, '٠', 'app:fancy'), format-number(number('x'), '٠', 'app:fancy')"
      )
    ).toEqual(['xs:string 1.234,5', 'xs:string 1,234.5', 'xs:string −١٢', 'xs:string ∞', 'xs:string ?']);
  });

  it.each([
    [{ decimalFormat: { percent: 'pc' } }, 'The percent of the decimal format decimalFormat must be one character'],
    [
      { decimalFormat: { grouping: ',' } },
      'grouping is not a property of a decimal format, as the decimal format decimalFormat gives it',
    ],
    [
      { decimalFormats: { d: { zeroDigit: 'a' } } },
      'The zeroDigit of the decimal format d must be a digit of value zero',
    ],
    [
      { decimalFormats: { d: { digit: '.' } } },
      'The characters the decimal format d uses in a picture must all be different',
    ],
    [{ decimalFormats: { 'a:b': {} } }, 'a:b is no decimal format name: write Q{uri}local for one in a namespace'],
    [{ decimalFormats: { 'Q{}d': {}, d: {} } }, 'The decimal format d is given twice'],
  ] as const)('refuses the decimal formats of %o', (options, message) => {
    expect(() => kind.create(options as XPathCompilerOptions)).toThrow(new InvalidArgumentError(message));
  });

  it('has the function groups it is given, a function replacing its own of the same name and arity', () => {
    expect(() => run(kind.create(), 'transform(map {})')).toThrow(expect.objectContaining({ code: 'FOXT0004' }));
    const compiler = kind.create({ functions: [TRANSFORM_GROUP, APP_GROUP] });
    expect(run(compiler, "transform(map {}), shout('hey'), upper-case('a')")).toEqual([
      'map{}',
      'xs:string hey!',
      'xs:string A',
    ]);
  });

  it('keeps the executables it makes by expression and variables, unless told not to', () => {
    const caching = kind.create();
    const first = caching.compile('$a + 1', { variables: ['a'] });
    expect(caching.compile('$a + 1', { variables: ['a'] })).toBe(first);
    expect(caching.compile('$a + 1', { variables: { a: 'xs:integer' } })).not.toBe(first);
    expect(caching.compile('$a  + 1', { variables: ['a'] })).not.toBe(first);
    const fresh = kind.create({ cache: false });
    expect(fresh.compile('1')).not.toBe(fresh.compile('1'));
  });

  it.each([
    ['1 +', { code: 'XPST0003', offset: { start: 3, end: 3 }, position: { line: 1, column: 4 } }],
    ['(1,\n  2,\r\n  $nope)', { code: 'XPST0008', offset: { start: 12, end: 17 }, position: { line: 3, column: 3 } }],
    ['nope(1)', { code: 'XPST0017', offset: { start: 0, end: 4 }, position: { line: 1, column: 1 } }],
    ['zz:a', { code: 'XPST0081', offset: { start: 0, end: 4 }, position: { line: 1, column: 1 } }],
    ["'𝄞' || $x", { code: 'XPST0008', offset: { start: 8, end: 10 }, position: { line: 1, column: 8 } }],
  ])('raises the static error of %j with its span and position', (expression, expected) => {
    expect(staticError(kind.create(), expression)).toMatchObject(expected);
  });
});

describe('lean compiler', () => {
  it('raises XPST0017 for a function in a group it lacks, naming the group to add', () => {
    expect(staticError(new LeanXPathCompiler(), "matches('a', 'a')")).toEqual({
      code: 'XPST0017',
      description:
        "There is no function matches#2: it is in the regex group; add regexFunctions from @exemplarjs/xpath/groups/regex to the compiler's functions, or compile with compileAsync",
      offset: { start: 0, end: 7 },
      position: { line: 1, column: 1 },
    });
  });

  it('has the core functions and the groups it is given', () => {
    const compiler = new LeanXPathCompiler({ functions: [regexFunctions, regexFunctions] });
    expect(run(compiler, "matches('a', 'a'), count((1, 2)), compare('a', 'b')")).toEqual([
      'xs:boolean true',
      'xs:integer 2',
      'xs:integer -1',
    ]);
    expect(staticError(compiler, "format-integer(1, '1')")).toMatchObject({ code: 'XPST0017' });
  });

  it('loads the groups an expression calls or names before compiling it asynchronously, into the cache compile uses', async () => {
    const compiler = new LeanXPathCompiler();
    // function-lookup finds a function by a name it computes only once its group is loaded.
    const executable = await compiler.compileAsync(
      "format-integer(1, 'I'), map:size(map {}), array:size([]), upper-case#1('x'), function-lookup(xs:QName('fn:serialize'), 1)"
    );
    expect(valueText(executable.evaluate())).toEqual(['xs:string I', 'xs:integer 0', 'xs:integer 0', 'xs:string X']);
    expect(
      compiler.compile(
        "format-integer(1, 'I'), map:size(map {}), array:size([]), upper-case#1('x'), function-lookup(xs:QName('fn:serialize'), 1)"
      )
    ).toBe(executable);
    expect(run(compiler, "format-number(1, '0')")).toEqual(['xs:string 1']);
    await expect(compiler.compileAsync('1 +')).rejects.toMatchObject({ code: 'XPST0003' });
  });

  it('finds through function-lookup only the functions of groups it has', async () => {
    const compiler = new LeanXPathCompiler({ functions: [formattingFunctions, higherOrderFunctions] });
    const lookup = "function-lookup(xs:QName('fn:matches'), 2) => exists()";
    expect(run(compiler, lookup)).toEqual(['xs:boolean false']);
    await compiler.compileAsync("matches('a', 'a')");
    expect(run(compiler, `${lookup}, 1`)).toEqual(['xs:boolean true', 'xs:integer 1']);
  });
});
