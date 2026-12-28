import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmNode } from '@exemplarjs/xdm';
import { XPathCompiler } from '@/index';
import { type Atom, generalOutcomes, OPERATORS, type OperandValue, valueOutcomes } from './comparison-rules.ts';
import { awaited, BASE_URI, parse } from './fixtures.ts';
import { METHODS, resultOrCode } from './methods.ts';
import { COMPATIBILITY_MODES, COMPILER_OPTIONS } from './regimes.ts';

/** The texts of the children of the context element, by name. */
const CHILDREN = [
  ['v', '1'],
  ['v', '2'],
  ['v', 'b'],
  ['w', 'true'],
  ['s', ' 2 '],
  ['d', '2020-01-01'],
  ['t', 'PT2H'],
  ['y', 'P1Y'],
  ['e', ''],
] as const;

const CONTENT = CHILDREN.map(([name, text]) => `<${name}>${text}</${name}>`).join('');

/** The element comparisons are evaluated from. */
const ROOT = parse(`<r a="2"><!--2-->${CONTENT}</r>`, `${BASE_URI}values.xml`).children()[0] as XdmNode;

/** A whole number too large for a double, and the double nearest to it. */
const LARGE = 9_007_199_254_740_993n;
const LARGE_AS_DOUBLE = Number(LARGE);

const integers = (...values: readonly (bigint | number)[]): Atom[] =>
  values.map((value) => ({ type: 'integer', value: BigInt(value) }));
const strings = (...values: readonly string[]): Atom[] => values.map((value) => ({ type: 'string', value }));
const untyped = (...values: readonly string[]): Atom[] => values.map((value) => ({ type: 'untyped', value }));
const booleans = (...values: readonly boolean[]): Atom[] => values.map((value) => ({ type: 'boolean', value }));
const atom = (type: Atom['type'], value: Atom['value']): Atom => ({ type, value });

const VARIABLES = {
  two: 2n,
  half: 0.5,
  text: 'b',
  flag: true,
  untyped: XdmAtomicValue.untypedAtomic('2'),
  none: [],
  mixed: [5n, 'b'],
  nodes: ROOT.children().filter((node) => node.localName === 'v'),
};

/** Nodes, by the values they atomize to. */
const nodes = (atoms: readonly Atom[]): OperandValue => ({ atoms, startsWith: 'node' });

/**
 * The operands, each with what it evaluates to: the same values as literals, variables, calls, nodes and what waits for a
 * resource, as the compiler has a form of comparison for some of them and not for others.
 */
const OPERANDS: Readonly<Record<string, OperandValue>> = {
  '2': { atoms: integers(2) },
  $two: { atoms: integers(2) },
  'count(v)': { atoms: integers(3) },
  'position()': { atoms: integers(1) },
  [String(LARGE)]: { atoms: integers(LARGE) },
  '1.5': { atoms: [atom('decimal', 1.5)] },
  '2e0': { atoms: [atom('double', 2)] },
  $half: { atoms: [atom('double', 0.5)] },
  'number(@a)': { atoms: [atom('double', 2)] },
  "number('b')": { atoms: [atom('double', Number.NaN)] },
  [`${LARGE_AS_DOUBLE}e0`]: { atoms: [atom('double', LARGE_AS_DOUBLE)] },
  '(1, 2)': { atoms: integers(1, 2) },
  '1 to 3': { atoms: integers(1, 2, 3) },
  '2 to 1': { atoms: [] },
  "'2'": { atoms: strings('2') },
  "'b'": { atoms: strings('b') },
  "''": { atoms: strings('') },
  $text: { atoms: strings('b') },
  'string(@a)': { atoms: strings('2') },
  'local-name(d)': { atoms: strings('d') },
  "('v', 'd')": { atoms: strings('v', 'd') },
  "xs:anyURI('b')": { atoms: [atom('uri', 'b')] },
  "xs:anyURI('2')": { atoms: [atom('uri', '2')] },
  "(xs:anyURI('2'), 'b')": { atoms: [atom('uri', '2'), ...strings('b')] },
  "xs:untypedAtomic('2')": { atoms: untyped('2') },
  $untyped: { atoms: untyped('2') },
  'data(@a)': { atoms: untyped('2') },
  'data(v)': { atoms: untyped('1', '2', 'b') },
  '@a': nodes(untyped('2')),
  v: nodes(untyped('1', '2', 'b')),
  'v[2]': nodes(untyped('2')),
  s: nodes(untyped(' 2 ')),
  'data(s)': { atoms: untyped(' 2 ') },
  w: nodes(untyped('true')),
  d: nodes(untyped('2020-01-01')),
  t: nodes(untyped('PT2H')),
  y: nodes(untyped('P1Y')),
  e: nodes(untyped('')),
  'comment()': nodes(strings('2')),
  $nodes: nodes(untyped('1', '2', 'b')),
  none: { atoms: [] },
  'true()': { atoms: booleans(true) },
  'exists(none)': { atoms: booleans(false) },
  $flag: { atoms: booleans(true) },
  '(true(), false())': { atoms: booleans(true, false) },
  "xs:date('2020-01-01')": { atoms: [atom('date', '2020-01-01')] },
  "xs:dayTimeDuration('PT3H')": { atoms: [atom('dayTimeDuration', 'PT3H')] },
  "xs:yearMonthDuration('P1Y')": { atoms: [atom('yearMonthDuration', 'P1Y')] },
  '()': { atoms: [] },
  $none: { atoms: [] },
  "(1, 'b')": { atoms: [...integers(1), ...strings('b')] },
  $mixed: { atoms: [...integers(5), ...strings('b')] },
  '(v[1], 5)': nodes([...untyped('1'), ...integers(5)]),
  "('b', v)": { atoms: [...strings('b'), ...untyped('1', '2', 'b')] },
  "[1, 'b']": { atoms: [...integers(1), ...strings('b')], startsWith: 'array' },
  '[]': { atoms: [], startsWith: 'array' },
  [awaited('$two')]: { atoms: integers(2) },
  [awaited("'b'")]: { atoms: strings('b') },
  [awaited('v')]: nodes(untyped('1', '2', 'b')),
  [awaited('true()')]: { atoms: booleans(true) },
};

/** Operands that read the focus, each with what it evaluates to for a child of the context element. */
const FOCUS_OPERANDS: Readonly<Record<string, (name: string, text: string) => OperandValue>> = {
  '.': (_name, text) => nodes(untyped(text)),
  'text()': (_name, text) => (text === '' ? { atoms: [] } : nodes(untyped(text))),
  'string()': (_name, text) => ({ atoms: strings(text) }),
  'string-length()': (_name, text) => ({ atoms: integers(text.length) }),
  'local-name()': (name) => ({ atoms: strings(name) }),
};

/** One way of evaluating in one mode, as comparisons are checked. */
interface Setting {
  readonly compiler: XPathCompiler;
  readonly isCompatible: boolean;
}

/** The strings an expression gives from the context element by each of the methods, or the code of the error it raises. */
function resultsOf({ compiler }: Setting, expression: string): Promise<(string[] | string)[]> {
  const evaluation = { compiler, contextItem: ROOT, variables: VARIABLES };
  return Promise.all(METHODS.map((methods) => resultOrCode(methods, 'evaluateStrings', evaluation, expression)));
}

/** The comparisons of an operand with every other that give what the rules do not. */
async function wrongComparisons(setting: Setting, left: string, value: OperandValue): Promise<object[]> {
  const wrong: object[] = [];
  for (const [right, other] of Object.entries(OPERANDS)) {
    for (const [general, operator] of OPERATORS) {
      const outcomes = {
        [general]: generalOutcomes(value, operator, other, setting.isCompatible),
        [operator]: valueOutcomes(value, operator, other),
      };
      for (const [written, expected] of Object.entries(outcomes)) {
        const expression = `(${left}) ${written} (${right})`;
        const results = await resultsOf(setting, expression);
        if (!results.every((result) => expected.has(String(result)))) wrong.push({ expression, results, expected });
      }
    }
  }
  return wrong;
}

/** The conditions on the context element's children, by an operand that reads the focus, that select others than the rules do. */
async function wrongConditions(
  setting: Setting,
  left: string,
  valueOf: (name: string, text: string) => OperandValue
): Promise<object[]> {
  const wrong: object[] = [];
  for (const [right, other] of Object.entries(OPERANDS)) {
    for (const [general, operator] of OPERATORS) {
      const expected = CHILDREN.map(([name, text]) =>
        generalOutcomes(valueOf(name, text), operator, other, setting.isCompatible)
      );
      const expression = `let $value := (${right}) return *[${left} ${general} $value]/count(preceding-sibling::*)`;
      const results = await resultsOf(setting, expression);
      const areRight = results.every((result) =>
        typeof result === 'string'
          ? expected.some((outcomes) => outcomes.has(result))
          : expected.every((outcomes, index) => outcomes.has(result.includes(`${index}`) ? 'true' : 'false'))
      );
      if (!areRight) wrong.push({ expression, results, expected });
    }
  }
  return wrong;
}

describe.each(COMPATIBILITY_MODES)(
  'a comparison gives what the rules of XPath §3.7 do, in %s',
  (_mode, isCompatible) => {
    const compiler = new XPathCompiler({ ...COMPILER_OPTIONS, xpath10Compatible: isCompatible });
    const setting = { compiler, isCompatible };

    it.each(Object.entries(OPERANDS))('for %s and every operand', async (left, value) => {
      expect(await wrongComparisons(setting, left, value)).toEqual([]);
    });

    it.each(Object.entries(FOCUS_OPERANDS))(
      'as the condition of a step, for %s and every operand',
      async (left, valueOf) => {
        expect(await wrongConditions(setting, left, valueOf)).toEqual([]);
      }
    );
  }
);
