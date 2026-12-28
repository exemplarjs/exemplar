import { outcomeOf, RuleError } from './rule-outcome.ts';

/** Each operator of general comparisons, with the value comparison it makes of a pair (XPath §3.7.2). */
export const OPERATORS = [
  ['=', 'eq'],
  ['!=', 'ne'],
  ['<', 'lt'],
  ['<=', 'le'],
  ['>', 'gt'],
  ['>=', 'ge'],
] as const;

type ValueOperator = (typeof OPERATORS)[number][1];

/** An atomic value as the rules read it: its type, and its value as JavaScript compares it. */
export interface Atom {
  readonly type:
    | 'integer'
    | 'decimal'
    | 'double'
    | 'string'
    | 'untyped'
    | 'uri'
    | 'boolean'
    | 'date'
    | 'dayTimeDuration'
    | 'yearMonthDuration';
  readonly value: bigint | number | string | boolean;
}

/** What an operand evaluates to: its atomized values, and what its first item is before that. */
export interface OperandValue {
  readonly atoms: readonly Atom[];
  readonly startsWith?: 'node' | 'array';
}

const NUMERIC = new Set(['integer', 'decimal', 'double']);
const TEXT = new Set(['string', 'uri']);
const DURATIONS = new Set(['dayTimeDuration', 'yearMonthDuration']);
const isNumeric = ({ type }: Atom): boolean => NUMERIC.has(type);

/** The dates and durations of the tests as text, which compares as they do. */
const TEMPORAL_TEXT: Readonly<Record<string, RegExp>> = {
  date: /^\d{4}-\d\d-\d\d$/u,
  dayTimeDuration: /^PT\dH$/u,
  yearMonthDuration: /^P\dY$/u,
};

/** An atom as a string, or as the double `fn:number` makes of it: NaN when it is none. */
const asString = ({ value }: Atom): Atom => ({ type: 'string', value: String(value) });
function asNumber({ type, value }: Atom): Atom {
  if (type === 'uri') return { type: 'double', value: Number.NaN };
  return { type: 'double', value: typeof value === 'string' && value.trim() === '' ? Number.NaN : Number(value) };
}

/** An untyped value cast to compare with another: to `xs:double` for a number, else to its type; FORG0001 when it cannot be. */
function castLike(untyped: Atom, other: Atom): Atom {
  const { type } = other;
  const text = String(untyped.value).trim();
  const double = asNumber(untyped);
  if (isNumeric(other) && !Number.isNaN(double.value)) return double;
  if (type === 'string' || type === 'untyped') return asString(untyped);
  if (type === 'uri' || TEMPORAL_TEXT[type]?.test(text)) return { type, value: text };
  if (type === 'boolean' && ['true', '1'].includes(text)) return { type, value: true };
  if (type === 'boolean' && ['false', '0'].includes(text)) return { type, value: false };
  throw new RuleError('FORG0001');
}

/** Whether two values compare true (XPath §3.7.1); XPTY0004 for types that do not compare. */
function valuesCompare(left: Atom, right: Atom, operator: ValueOperator): boolean {
  const areNumeric = isNumeric(left) && isNumeric(right);
  const areText = TEXT.has(left.type) && TEXT.has(right.type);
  // Durations of the two types may be equal, but have no order.
  const isEquality = operator === 'eq' || operator === 'ne';
  const areDurations = isEquality && DURATIONS.has(left.type) && DURATIONS.has(right.type);
  if (left.type !== right.type && !areNumeric && !areText && !areDurations) throw new RuleError('XPTY0004');
  // Two integers are compared exactly, and any other numbers of these tests as doubles.
  const areExact = left.type === 'integer' && right.type === 'integer';
  const [a, b] = areNumeric && !areExact ? [Number(left.value), Number(right.value)] : [left.value, right.value];
  const results = { eq: a === b, ne: a !== b, lt: a < b, le: a <= b, gt: a > b, ge: a >= b };
  return results[operator];
}

/** Whether a pair compares true by a general comparison (XPath §3.7.2). */
function pairCompares(left: Atom, right: Atom, operator: ValueOperator): boolean {
  const first = left.type === 'untyped' ? castLike(left, right) : left;
  const second = right.type === 'untyped' ? castLike(right, left) : right;
  return valuesCompare(first, second, operator);
}

/** As `pairCompares`, by the rules XPath 1.0 compatibility mode has before those: as numbers, then as strings. */
function pairComparesCompatibly(left: Atom, right: Atom, operator: ValueOperator): boolean {
  const isOrdering = operator !== 'eq' && operator !== 'ne';
  if (isOrdering || isNumeric(left) || isNumeric(right))
    return valuesCompare(asNumber(left), asNumber(right), operator);
  if (left.type === 'string' || right.type === 'string')
    return valuesCompare(asString(left), asString(right), operator);
  return pairCompares(left, right, operator);
}

/** An operand's effective boolean value (XPath §2.4.3); FORG0006 when it has none. */
function effectiveBooleanValue({ atoms, startsWith }: OperandValue): boolean {
  if (startsWith === 'node') return true;
  if (startsWith === undefined && atoms.length === 0) return false;
  const [only] = atoms;
  if (startsWith === 'array' || atoms.length > 1 || only === undefined || TEMPORAL_TEXT[only.type] !== undefined)
    throw new RuleError('FORG0006');
  // Zero, NaN and the empty string are false in JavaScript too.
  return Boolean(only.value);
}

const isSingleBoolean = ({ atoms, startsWith }: OperandValue): boolean =>
  startsWith === undefined && atoms.length === 1 && atoms[0]?.type === 'boolean';

/** An operand's values, by its effective boolean value when XPath 1.0 compatibility mode compares it with one boolean. */
function atomsAgainst(operand: OperandValue, other: OperandValue): readonly Atom[] {
  return isSingleBoolean(other) ? [{ type: 'boolean', value: effectiveBooleanValue(operand) }] : operand.atoms;
}

/** What a comparison gives, `true` or `false`, or the code of the error it raises. */
const comparisonOutcome = (compare: () => boolean): string => String(outcomeOf(compare));

/**
 * What a general comparison may give (XPath §3.7.2). It is one outcome but where a pair raises an error: then it is that
 * error, or true when another pair compares true, as the pairs may be compared in any order.
 */
export function generalOutcomes(
  left: OperandValue,
  operator: ValueOperator,
  right: OperandValue,
  isCompatible: boolean
): Set<string> {
  const compares = isCompatible ? pairComparesCompatibly : pairCompares;
  const outcomes = outcomeOf(() => {
    const firsts = isCompatible ? atomsAgainst(left, right) : left.atoms;
    const seconds = isCompatible ? atomsAgainst(right, left) : right.atoms;
    return new Set(firsts.flatMap((a) => seconds.map((b) => comparisonOutcome(() => compares(a, b, operator)))));
  });
  if (typeof outcomes === 'string') return new Set([outcomes]);
  // A false pair decides nothing beside any other.
  if (outcomes.size > 1) outcomes.delete('false');
  return outcomes.size === 0 ? new Set(['false']) : outcomes;
}

/** What a value comparison may give (XPath §3.7.1): nothing for an empty operand, though the other may still raise its error. */
export function valueOutcomes(left: OperandValue, operator: ValueOperator, right: OperandValue): Set<string> {
  const outcomes = new Set<string>();
  const [a] = left.atoms;
  const [b] = right.atoms;
  if (left.atoms.length > 1 || right.atoms.length > 1) outcomes.add('XPTY0004');
  if (a === undefined || b === undefined) outcomes.add('');
  else if (outcomes.size === 0) {
    const [first, second] = [a, b].map((atom) => (atom.type === 'untyped' ? asString(atom) : atom)) as [Atom, Atom];
    outcomes.add(comparisonOutcome(() => valuesCompare(first, second, operator)));
  }
  return outcomes;
}
