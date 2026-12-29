import type { XPathCompiler } from '@/index';
import type { SequenceTypeMatcher } from '@/static/matchers';
import { ARGUMENTS, XPATH_31_ARGUMENTS, resultOf } from './argument-values.ts';
import { ARITIES, type FunctionArity, prefixedName } from './library-catalog.ts';
import { METHODS } from './methods.ts';

/** An expression with `_` where a value is used. */
type Use = string;

/** What every other parameter of a function is given, by its type or its item type. */
const USUAL_ARGUMENTS: Readonly<Record<string, string>> = {
  // It is a collation's URI, as that is what most required strings are.
  'xs:string': "'http://www.w3.org/2005/xpath-functions/collation/codepoint'",
  'xs:string?': "'b'",
  'xs:anyAtomicType': "'b'",
  'item()': "'b'",
  'xs:integer': '1',
  'xs:double': '1e0',
  'xs:numeric': '1',
  'xs:QName': "xs:QName('v')",
  'xs:duration': "xs:dayTimeDuration('PT1H')",
  'xs:dayTimeDuration': "xs:dayTimeDuration('PT1H')",
  'xs:dateTime': "xs:dateTime('2020-01-01T10:00:00')",
  'xs:date': "xs:date('2020-01-01')",
  'xs:time': "xs:time('10:00:00')",
  'node()': 'v[2]',
  'element()': 'v[2]',
  'map(*)': "map{'b': 1}",
  'array(*)': "['b', 2]",
  'function(*)': 'concat#2',
};

/** An argument that a parameter takes. */
function usualArgument({ text, itemType }: SequenceTypeMatcher): string {
  const { shape } = itemType;
  if (shape.kind !== 'function' || shape.signature === undefined)
    return (USUAL_ARGUMENTS[text] ?? USUAL_ARGUMENTS[itemType.text]) as string;
  if (shape.signature.parameterTypes.length > 1) return 'function($first, $second) { $first, $second }';
  return shape.signature.returnType.itemType.text === 'xs:boolean' ? 'boolean#1' : 'data#1';
}

/** An argument for each parameter of a function of an arity. */
const usualArguments = ({ definition, arity }: FunctionArity): string[] =>
  definition.parameterTypes.slice(0, arity).map((type) => usualArgument(type));

/** A function called with the value as each of its arguments in turn. */
function usesIn(each: FunctionArity): Use[] {
  const usual = usualArguments(each);
  return usual.map((_, index) => `${prefixedName(each.definition)}(${usual.with(index, '_').join(', ')})`);
}

/** Uses in the language beyond its functions. */
const LANGUAGE_USES: readonly Use[] = [
  // Its truth.
  'if (_) then 1 else 2',
  '_ and true()',
  'false() or _',
  'v[_]',
  '(1 to 3)[_]',
  'some $item in _ satisfies $item',
  'every $item in _ satisfies $item = 2',
  // A number, a string or one item.
  '_ + 1',
  '2 - _',
  '_ * 1.5',
  '_ div 2',
  '_ idiv 2',
  '_ mod 2',
  '-_',
  'count(1 to _)',
  '_ to 3',
  "_ || 'x'",
  "_ => concat('x')",
  '_ is v[1]',
  '_ << v[2]',
  // A comparison.
  '_ = 2',
  "'b' = _",
  '_ != v',
  '_ < 2',
  '_ eq 2',
  "_ ne 'b'",
  // Nodes.
  '_/name()',
  '_/..',
  '_//v',
  '_ | v',
  '_ intersect v',
  'v except _',
  // Items.
  '_[1]',
  '_[last()]',
  '_[. = 2]',
  '_ ! string()',
  '(_, 0)',
  'for $item in _ return ($item, 0)',
  'let $value := _ return ($value, count($value))',
  // A key, a member, or what is looked in.
  "map{'k': _}",
  'map{_: 1}',
  '[_, 0]',
  'array{_}',
  "map{'b': 5, 2: 6}(_)",
  "map{'b': 5, 2: 6}?(_)",
  '[5, 6, 7](_)',
  '[5, 6, 7]?(_)',
  '_?*',
  '_?1',
  "_('k')",
  // A type.
  '_ instance of xs:integer',
  '_ instance of xs:string?',
  '_ instance of node()+',
  '_ treat as item()+',
  '_ cast as xs:string?',
  '_ cast as xs:integer',
  '_ castable as xs:double',
  'xs:boolean(_)',
];

const USES: readonly Use[] = [...LANGUAGE_USES, ...ARITIES.flatMap((each) => usesIn(each))];

/** The functions that may leave out their last argument for the context item, each as it is called without it and with it. */
export const CONTEXT_CALLS: readonly (readonly [string, string])[] = ARITIES.filter(
  ({ definition, arity }) =>
    definition.reads !== undefined &&
    ARITIES.some((each) => each.arity === arity + 1 && prefixedName(each.definition) === prefixedName(definition))
).map(({ definition, arity }) => {
  const name = prefixedName(definition);
  const given = usualArguments({ definition, arity });
  // These read the item's string, as F&O §5.4.4 and §5.4.5 say of the call without an argument.
  const item = ['string-length', 'normalize-space'].includes(definition.localName) ? 'string(.)' : '.';
  return [`${name}(${given.join(', ')})`, `${name}(${[...given, item].join(', ')})`];
});

/** The arguments, integers too large for a double, and a string a function does not give. */
export const VALUES = [
  ...Object.keys({ ...ARGUMENTS, ...XPATH_31_ARGUMENTS }),
  '9007199254740993',
  'sum((9007199254740993, 2))',
  "environment-variable('none')",
];

/** A use of a value written as an expression. */
const write = (use: Use, value: string): string => use.replace('_', `(${value})`);

/** What two expressions give by each of the methods, where it is not the same. */
async function differences(compiler: XPathCompiler, first: string, second: string): Promise<object[]> {
  const different: object[] = [];
  for (const methods of METHODS) {
    const actual = await resultOf(methods, compiler, first);
    const expected = await resultOf(methods, compiler, second);
    if (actual !== expected) different.push({ expression: first, methods: methods.name, actual, expected });
  }
  return different;
}

/** The uses of a value that give something else where the compiler knows the value than where it does not. */
export async function differentUses(compiler: XPathCompiler, value: string): Promise<object[]> {
  const different: object[] = [];
  for (const use of USES)
    different.push(...(await differences(compiler, write(use, value), write(use, `$same(${value})`))));
  return different;
}

/** The values as context item for which a call without its last argument gives something else than the call with it. */
export async function differentContextCalls(
  compiler: XPathCompiler,
  implicit: string,
  explicit: string
): Promise<object[]> {
  const different: object[] = [];
  for (const value of VALUES) {
    for (const operator of ['!', '/'])
      different.push(
        ...(await differences(compiler, `(${value}) ${operator} ${implicit}`, `(${value}) ${operator} ${explicit}`))
      );
  }
  return different;
}
