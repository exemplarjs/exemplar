import {
  type AtomicType,
  type ComparisonOperator as ValueOperator,
  isIntegerType,
  isNumericType,
} from '@exemplarjs/xdm';
import { isStringLike, isTextType } from '@exemplarjs/xdm/internal';
import type { Expression } from '@/expressions/expression';
import { CountCall } from '@/expressions/functions/count-call';
import { FilterExpression } from '@/expressions/navigation/filter-expression';
import { PositionPredicate } from '@/expressions/navigation/predicate';
import { ArithmeticExpression } from '@/expressions/operators/arithmetic-expression';
import { CompatibleArithmetic } from '@/expressions/operators/compatible-arithmetic';
import { CompatibleUnary } from '@/expressions/operators/compatible-unary';
import { CountComparison } from '@/expressions/operators/count-comparison';
import { type ComparisonOperands, GeneralComparison } from '@/expressions/operators/general-comparison';
import { NodeComparison } from '@/expressions/operators/node-comparison';
import { NodeStringComparison } from '@/expressions/operators/node-string-comparison';
import { NodeValueComparison } from '@/expressions/operators/node-value-comparison';
import { NumberValueComparison } from '@/expressions/operators/number-value-comparison';
import { RangeComparison } from '@/expressions/operators/range-comparison';
import { RangeExpression } from '@/expressions/operators/range-expression';
import { SimpleMap } from '@/expressions/operators/simple-map';
import { StringValueComparison } from '@/expressions/operators/string-value-comparison';
import { UnaryExpression } from '@/expressions/operators/unary-expression';
import { ValueComparison } from '@/expressions/operators/value-comparison';
import { Literal } from '@/expressions/values/literal';
import { castOptions } from '@/runtime/casts';
import { READS_NOTHING } from '@/runtime/dynamic-context';
import { GeneralComparer, WRITTEN_ON_LEFT, WRITTEN_ON_RIGHT } from '@/runtime/general-comparison';
import type {
  ArithmeticSyntax,
  ComparisonSyntax,
  RangeSyntax,
  SimpleMapSyntax,
  UnarySyntax,
} from '@/syntax/syntax-tree';
import { withCardinality } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** The value comparison each general comparison applies to every pair. */
const GENERAL_TO_VALUE: Readonly<Record<string, ValueOperator>> = {
  '=': 'eq',
  '!=': 'ne',
  '<': 'lt',
  '<=': 'le',
  '>': 'gt',
  '>=': 'ge',
};

/** Each operator as a comparison reads it with its operands the other way round. */
const CONVERSE_OPERATORS: Readonly<Record<ValueOperator, ValueOperator>> = {
  eq: 'eq',
  ne: 'ne',
  lt: 'gt',
  le: 'ge',
  gt: 'lt',
  ge: 'le',
};

/** The most a count is compared with for it to be counted only so far. */
const MAXIMUM_BOUND = 1000;

/** The non-negative integer a literal is, when it is small; undefined for any other expression. */
function smallInteger(expression: Expression): number | undefined {
  if (!(expression instanceof Literal) || !isIntegerType(expression.value.type)) return undefined;
  const integer = Number(expression.value.value);
  return integer >= 0 && integer <= MAXIMUM_BOUND ? integer : undefined;
}

/** Whether an expression reads nothing of the focus and gives nodes or text, which nodes are compared with as strings, as `'a'` and `$person/@id` do. */
function isInvariantText({ type, reads }: Expression): boolean {
  if (reads !== READS_NOTHING) return false;
  return type.items === 'nodes' || (type.atomicType !== undefined && isStringLike(type.atomicType));
}

/** Whether an expression gives only nodes or only text values, which XPath 1.0 compatibility mode compares as any comparison does. */
function comparesAsText({ type: { items, atomicType } }: Expression): boolean {
  return items === 'nodes' || (atomicType !== undefined && isTextType(atomicType));
}

/** Whether a general comparison in XPath 1.0 compatibility mode needs that mode's rules: any but `=` and `!=` between text. */
function needsCompatibleRules(left: Expression, right: Expression, operator: ValueOperator): boolean {
  return (operator !== 'eq' && operator !== 'ne') || !comparesAsText(left) || !comparesAsText(right);
}

/** Whether an expression gives at most one atomic value of a type a test accepts. */
function atMostOneAtomic(
  { type: { cardinality, atomicType } }: Expression,
  accepts: (type: AtomicType) => boolean
): boolean {
  return cardinality !== 'many' && atomicType !== undefined && accepts(atomicType);
}

/** Builds a form of general comparison for the operands it serves; undefined for any other. */
type ComparisonBuilder = (operands: ComparisonOperands, comparer: GeneralComparer) => Expression | undefined;

/** Any value with a range, but by XPath 1.0 compatibility mode's rules. */
const buildRangeComparison: ComparisonBuilder = ({ operand, value, operator }, { isCompatible }) =>
  !isCompatible && value instanceof RangeExpression ? new RangeComparison(operand, operator, value) : undefined;

/** `count(X)` with a small literal integer, as a count that stops when the answer is known. */
function buildCountComparison({ operand, value, operator }: ComparisonOperands): Expression | undefined {
  const bound = smallInteger(value);
  if (!(operand instanceof CountCall) || bound === undefined) return undefined;
  return new CountComparison(operand.counted, operator, bound);
}

/** Nodes with nodes or text that read nothing of the focus, but by XPath 1.0 compatibility mode's rules. */
const buildNodeStringComparison: ComparisonBuilder = (operands, comparer) =>
  !comparer.isCompatible && operands.operand.type.items === 'nodes' && isInvariantText(operands.value)
    ? new NodeStringComparison(operands, comparer)
    : undefined;

/** Nodes with any other value that reads nothing of the focus, but by XPath 1.0 compatibility mode's rules. */
const buildNodeValueComparison: ComparisonBuilder = (operands, comparer) =>
  !comparer.isCompatible && operands.operand.type.items === 'nodes' && operands.value.reads === READS_NOTHING
    ? new NodeValueComparison(operands, comparer)
    : undefined;

/**
 * One string or untyped value with any value that reads nothing of the focus, but for ordering by XPath 1.0
 * compatibility mode's rules, which compare as numbers.
 */
const buildStringValueComparison: ComparisonBuilder = (operands, comparer) => {
  const { operand, value, operator } = operands;
  const ordersAsNumbers = comparer.isCompatible && operator !== 'eq' && operator !== 'ne';
  return !ordersAsNumbers && atMostOneAtomic(operand, isTextType) && value.reads === READS_NOTHING
    ? new StringValueComparison(operands, comparer)
    : undefined;
};

/** One number with any value. */
const buildNumberValueComparison: ComparisonBuilder = (operands, comparer) =>
  atMostOneAtomic(operands.operand, isNumericType) ? new NumberValueComparison(operands, comparer) : undefined;

/** The forms of general comparison that do less than comparing every pair, each tried before those after it. */
const COMPARISON_BUILDERS = [
  buildRangeComparison,
  buildCountComparison,
  buildNodeStringComparison,
  buildNodeValueComparison,
  buildStringValueComparison,
  buildNumberValueComparison,
];

/**
 * Builds a comparison. A general one is the first form that serves its operands, either way round, or else in general;
 * a count compared with a literal stops when the answer is known by any operator that compares values.
 */
export function buildComparison(syntax: ComparisonSyntax, context: BuildContext): Expression {
  const { operator } = syntax;
  const left = build(syntax.left, context);
  const right = build(syntax.right, context);
  if (operator === 'is' || operator === '<<' || operator === '>>') return new NodeComparison(left, operator, right);
  const { xpath10Compatible, evaluationContext } = context.staticContext;
  const compareStrings = evaluationContext.defaultCollation.compare;
  const general = GENERAL_TO_VALUE[operator];
  const valueOperator = general ?? (operator as ValueOperator);
  const written = { operand: left, value: right, operator: valueOperator, operandOnLeft: WRITTEN_ON_LEFT };
  const converse = {
    operand: right,
    value: left,
    operator: CONVERSE_OPERATORS[valueOperator],
    operandOnLeft: WRITTEN_ON_RIGHT,
  };
  if (general === undefined)
    return (
      buildCountComparison(written) ??
      buildCountComparison(converse) ??
      new ValueComparison(left, valueOperator, right, compareStrings)
    );
  const isCompatible = xpath10Compatible && needsCompatibleRules(left, right, general);
  const comparer = new GeneralComparer(general, castOptions(evaluationContext), isCompatible, compareStrings);
  for (const buildSpecialized of COMPARISON_BUILDERS) {
    const comparison = buildSpecialized(written, comparer) ?? buildSpecialized(converse, comparer);
    if (comparison !== undefined) return comparison;
  }
  return new GeneralComparison(written, comparer);
}

/** Builds `a + b` and the other arithmetic operators. */
export function buildArithmetic(syntax: ArithmeticSyntax, context: BuildContext): Expression {
  const [left, right] = [build(syntax.left, context), build(syntax.right, context)];
  if (context.staticContext.xpath10Compatible) return new CompatibleArithmetic(left, syntax.operator, right);
  return new ArithmeticExpression(left, syntax.operator, right);
}

/** Builds `-a` and `+a`. */
export function buildUnary(syntax: UnarySyntax, context: BuildContext): Expression {
  const operand = build(syntax.operand, context);
  if (context.staticContext.xpath10Compatible) return new CompatibleUnary(syntax.operator, operand);
  return new UnaryExpression(syntax.operator, operand);
}

/** An expression's first item alone, as XPath 1.0 compatibility mode reads an operand. */
export function firstItemOf(expression: Expression): Expression {
  return new FilterExpression(expression, new PositionPredicate(1));
}

/** Builds `a to b`; in XPath 1.0 compatibility mode each end is its first item. */
export function buildRange(syntax: RangeSyntax, context: BuildContext): Expression {
  const [from, to] = [build(syntax.left, context), build(syntax.right, context)];
  if (context.staticContext.xpath10Compatible) return new RangeExpression(firstItemOf(from), firstItemOf(to));
  return new RangeExpression(from, to);
}

/** Builds `a ! b`: `b` is built with an item of `a` as its focus. */
export function buildSimpleMap(syntax: SimpleMapSyntax, context: BuildContext): Expression {
  const left = build(syntax.left, context);
  const { built: right, slots } = context.buildRepeated(context.depth, () =>
    context.withFocusType(withCardinality(left.type, 'one'), () => build(syntax.right, context))
  );
  return new SimpleMap(left, right, slots);
}
