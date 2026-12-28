import { describe, expect, it } from 'vitest';
import type { XdmValue } from '@exemplarjs/xdm';
import { asynchronous, type FunctionDefinition } from '@/functions/function-library';
import { defineFunction, definePlainFunction } from '@/functions/signatures';
import { XPathCompiler } from '@/index';
import { ARGUMENTS, XPATH_31_ARGUMENTS, resultOf } from './argument-values.ts';
import { conversionOutcomes, type Indicator, type RuleItem } from './conversion-rules.ts';
import { METHODS } from './methods.ts';
import { COMPILER_OPTIONS } from './regimes.ts';

/** The item types arguments are given for, but for function types, to which functions are coerced. */
const ITEM_TYPES = [
  'xs:anyAtomicType',
  'xs:string',
  'xs:token',
  'xs:anyURI',
  'xs:numeric',
  'xs:decimal',
  'xs:integer',
  'xs:short',
  'xs:double',
  'xs:float',
  'xs:boolean',
  'xs:date',
  'xs:QName',
  'xs:untypedAtomic',
  'item()',
  'node()',
  'document-node()',
  'document-node(element(r))',
  'element()',
  'element(v)',
  'attribute()',
  'text()',
  'comment()',
  'function(*)',
  'map(*)',
  'map(xs:string, xs:integer)',
  'array(*)',
  'array(xs:integer)',
];
const INDICATORS: readonly Indicator[] = ['', '?', '*', '+'];

/** A sequence type a function declares, and the number its functions are named by. */
interface DeclaredType {
  readonly type: string;
  readonly indicator: Indicator;
  readonly number: number;
}

const DECLARED_TYPES: readonly DeclaredType[] = ITEM_TYPES.flatMap((type) =>
  INDICATORS.map((indicator) => ({ type, indicator }))
).map((declared, number) => ({ ...declared, number }));

/** Functions of a type's parameter and result that give back their argument, one for each form a function is written in. */
function functionsOf({ type, indicator, number }: DeclaredType): FunctionDefinition[] {
  const signature = `($value as ${type}${indicator}) as ${type}${indicator}`;
  const giveBack = ([value]: readonly XdmValue[]): XdmValue => value as XdmValue;
  return [
    defineFunction(`fn:general-${number}${signature}`, giveBack),
    asynchronous(defineFunction(`fn:waiting-${number}${signature}`, giveBack)),
    definePlainFunction(`fn:plain-${number}${signature}`, (_, value) => value),
  ];
}

/** A way of giving an argument to a declared type, as an expression. */
interface Conversion {
  readonly name: string;
  readonly write: (argument: string, declared: DeclaredType) => string;
  /** Whether XPath 1.0 compatibility mode changes it, as it does the arguments of static calls alone. */
  readonly isStatic: boolean;
  /** Whether the function takes plain values, and so gives back a new one. */
  readonly isPlain?: boolean;
}

/** A static call of a type's function of one form. */
const staticCall =
  (form: string) =>
  (argument: string, { number }: DeclaredType) =>
    `${form}-${number}((${argument}))`;

const CONVERSIONS: readonly Conversion[] = [
  { name: 'a static call', write: staticCall('general'), isStatic: true },
  { name: 'a static call of a function that may wait', write: staticCall('waiting'), isStatic: true },
  { name: 'a static call of a function on plain values', write: staticCall('plain'), isStatic: true, isPlain: true },
  {
    name: 'a call of a named function reference',
    write: (argument, { number }) => `general-${number}#1((${argument}))`,
    isStatic: false,
  },
  {
    name: 'a partial application',
    write: (argument, { number }) => `general-${number}(?)((${argument}))`,
    isStatic: false,
  },
  {
    name: 'a parameter of an inline function',
    write: (argument, { type, indicator }) => `function($value as ${type}${indicator}) { $value }((${argument}))`,
    isStatic: false,
  },
  {
    name: 'the result of an inline function',
    write: (argument, { type, indicator }) => `function($value) as ${type}${indicator} { $value }((${argument}))`,
    isStatic: false,
  },
];

/** The labels of a value of a type, those of the types derived from it as of the type itself. */
function withoutDerivedType(labels: string, { type }: DeclaredType): string {
  if (type === 'xs:string') return labels.replaceAll('xs:token', type);
  return type === 'xs:integer' ? labels.replaceAll('xs:short', type) : labels;
}

/** A compiler with the functions of every declared type. */
const compilerWithFunctions = (xpath10Compatible: boolean): XPathCompiler =>
  new XPathCompiler({
    ...COMPILER_OPTIONS,
    xpath10Compatible,
    functions: [{ name: 'tests', functions: DECLARED_TYPES.flatMap((declared) => functionsOf(declared)) }],
  });

/** Whether functions on plain values take a type: none takes at least one string, whose number they would not check. */
const isPlainType = ({ type, indicator }: DeclaredType): boolean => type !== 'xs:string' || indicator !== '+';

/** The ways an argument can be given to a declared type. */
const conversionsTo = (declared: DeclaredType): readonly Conversion[] =>
  isPlainType(declared) ? CONVERSIONS : CONVERSIONS.filter(({ isPlain }) => !isPlain);

/** The conversions of an argument that give what the rules do not. */
async function wrongConversions(
  compiler: XPathCompiler,
  isCompatible: boolean,
  argument: string,
  given: readonly RuleItem[]
): Promise<object[]> {
  const wrong: object[] = [];
  for (const declared of DECLARED_TYPES) {
    const { type, indicator } = declared;
    for (const { write, isStatic, isPlain } of conversionsTo(declared)) {
      const expected = conversionOutcomes(given, type, indicator, isCompatible && isStatic);
      // A string or an integer made anew is of the type itself.
      const isMadeAnew = isPlain || (isCompatible && isStatic);
      const read = (labels: string): string => (isMadeAnew ? withoutDerivedType(labels, declared) : labels);
      const expression = write(argument, declared);
      for (const methods of METHODS) {
        const actual = await resultOf(methods, compiler, expression);
        if (!expected.some((outcome) => read(outcome) === read(actual)))
          wrong.push({ expression, type: `${type}${indicator}`, methods: methods.name, actual, expected });
      }
    }
  }
  return wrong;
}

describe('an argument is converted to every declared type as the rules of XPath §3.1.5.2 say', () => {
  const compiler = compilerWithFunctions(false);
  const compatibleCompiler = compilerWithFunctions(true);

  it.each(Object.entries({ ...ARGUMENTS, ...XPATH_31_ARGUMENTS }))('for %s', async (argument, given) => {
    expect(await wrongConversions(compiler, false, argument, given)).toEqual([]);
  });

  it.each(Object.entries(ARGUMENTS))('for %s, in XPath 1.0 compatibility mode', async (argument, given) => {
    expect(await wrongConversions(compatibleCompiler, true, argument, given)).toEqual([]);
  });
});

/** A function that takes a function of a type and does something with it, called with another function. */
const coerced = (type: string, body: string, given: string): string =>
  `let $v := v return function($f as ${type}) { ${body} }(${given})`;

describe.each(METHODS)('a function is coerced to the type of a function (XPath §3.1.5.3), $name', (methods) => {
  const compiler = new XPathCompiler(COMPILER_OPTIONS);

  it.each([
    // Its arguments are converted to the type's parameters, then to its own.
    ['a number', coerced('function(xs:double) as xs:numeric', '$f(1)', 'function($x) { $x }'), 'xs:double 1'],
    ['a node', coerced('function(xs:string) as xs:string', '$f($v[1])', 'function($x) { $x }'), 'xs:string 1'],
    [
      'an argument converted twice',
      coerced('function(xs:integer) as xs:numeric', '$f($v[1])', 'function($x as xs:double) { $x }'),
      'xs:double 1',
    ],
    ['too many items', coerced('function(item()) as item()', '$f($v)', 'function($x) { 1 }'), 'XPTY0004'],
    ['an argument of another type', coerced('function(xs:integer) as item()', "$f('b')", 'data#1'), 'XPTY0004'],
    ['an argument its own type refuses', coerced('function(item()) as item()*', '$f(1)', 'upper-case#1'), 'XPTY0004'],
    // Its result is converted to the type's.
    ['a result atomized', coerced('function(item()) as xs:string', '$f($v[1])', 'function($x) { $x }'), 'xs:string 1'],
    ['a result promoted', coerced('function(item()) as xs:double', '$f(1)', 'count#1'), 'xs:double 1'],
    ['a result of another type', coerced('function(item()) as xs:integer', "$f('b')", 'string#1'), 'XPTY0004'],
    ['a result of too many', coerced('function(item()) as xs:integer', '$f(1)', 'function($x) { $x, $x }'), 'XPTY0004'],
    // Neither is until it is called.
    ['a function not called', coerced('function(item()) as xs:integer', "'b'", 'string#1'), 'xs:string b'],
    ['another number of parameters', coerced('function(item()) as item()*', "'b'", 'concat#2'), 'XPTY0004'],
    ['a value that is no function', coerced('function(item()) as item()*', "'b'", '1'), 'XPTY0004'],
    // It keeps its name and arity, and each of several is coerced.
    [
      'its name and arity',
      coerced('function(item()) as xs:integer', 'function-name($f), function-arity($f)', 'string#1'),
      'xs:QName fn:string, xs:integer 1',
    ],
    [
      'each of several functions',
      coerced('(function(item()) as xs:double)*', '$f ! .($v[2])', '(count#1, function($x) { $x })'),
      'xs:double 1, xs:double 2',
    ],
    [
      'a function coerced twice',
      coerced(
        'function(item()) as xs:double',
        'function($g as function(item()) as xs:string) { $g($v[2]) }($f)',
        'function($x) { $x }'
      ),
      'XPTY0004',
    ],
    // Maps and arrays are functions too.
    ['a map', coerced('function(xs:string) as xs:double', "$f('k')", "map{'k': 1}"), 'xs:double 1'],
    ['a key a map lacks', coerced('function(xs:string) as xs:integer', "$f('l')", "map{'k': 1}"), 'XPTY0004'],
    ['a key a map may lack', coerced('function(xs:string) as xs:integer?', "$f('l')", "map{'k': 1}"), ''],
    ['an array', coerced('function(item()) as xs:string', '$f(count($v))', '[1, 2, $v[3]]'), 'xs:string b'],
    ['an array given a string', coerced('function(xs:string) as item()*', "$f('1')", '[5]'), 'XPTY0004'],
    ['a map as a condition', "filter(('a', 'b'), map{'a': true(), 'b': false()})", 'xs:string a'],
    ['a map that lacks a condition', "filter(('a', 'b'), map{'a': true()})", 'XPTY0004'],
    ['an array as what is done with each', 'for-each((2, 1), [5, 6])', 'xs:integer 6, xs:integer 5'],
    // A function's own result is converted as an argument is.
    [
      'a function given as a result',
      'function() as function(item()) as xs:string { function($x) { $x } }()(v[1])',
      'xs:string 1',
    ],
  ])('%s', async (_name, expression, expected) => {
    expect(await resultOf(methods, compiler, expression)).toBe(expected);
  });
});
