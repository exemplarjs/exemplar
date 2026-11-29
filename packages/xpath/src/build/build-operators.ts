import { type CastOptions, type ComparisonOperator as ValueOperator, isIntegerType } from '@exemplarjs/xdm';
import { isStringLike, isTextType } from '@exemplarjs/xdm/internal';
import { IfExpression } from '@/expressions/control/if-expression';
import type { Expression } from '@/expressions/expression';
import { CountCall } from '@/expressions/functions/count-call';
import { FilterExpression } from '@/expressions/navigation/filter-expression';
import { PositionPredicate } from '@/expressions/navigation/predicate';
import { ArithmeticExpression } from '@/expressions/operators/arithmetic-expression';
import { CompatibleArithmetic } from '@/expressions/operators/compatible-arithmetic';
import { CompatibleUnary } from '@/expressions/operators/compatible-unary';
import { CountComparison } from '@/expressions/operators/count-comparison';
import { GeneralComparison } from '@/expressions/operators/general-comparison';
import { LogicalExpression } from '@/expressions/operators/logical-expression';
import { NodeComparison } from '@/expressions/operators/node-comparison';
import { NodeStringComparison } from '@/expressions/operators/node-string-comparison';
import { NodeValueComparison } from '@/expressions/operators/node-value-comparison';
import { RangeComparison } from '@/expressions/operators/range-comparison';
import { RangeExpression } from '@/expressions/operators/range-expression';
import { SetOperation } from '@/expressions/operators/set-operation';
import { SimpleMap } from '@/expressions/operators/simple-map';
import { StringConcatenation } from '@/expressions/operators/string-concatenation';
import { StringValueComparison } from '@/expressions/operators/string-value-comparison';
import { UnaryExpression } from '@/expressions/operators/unary-expression';
import { ValueComparison } from '@/expressions/operators/value-comparison';
import { Literal } from '@/expressions/values/literal';
import { castOptions } from '@/runtime/casts';
import { READS_NOTHING } from '@/runtime/dynamic-context';
import type {
  ArithmeticSyntax,
  ComparisonSyntax,
  IfSyntax,
  LogicalSyntax,
  RangeSyntax,
  SetOperationSyntax,
  SimpleMapSyntax,
  StringConcatenationSyntax,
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
const FLIPPED: Readonly<Record<ValueOperator, ValueOperator>> = {
  eq: 'eq',
  ne: 'ne',
  lt: 'gt',
  le: 'ge',
  gt: 'lt',
  ge: 'le',
};

/** Which side of its operator an operand of a comparison is written on, as its errors name the operands' types in order. */
const WRITTEN_ON_LEFT = true;
const WRITTEN_ON_RIGHT = false;

/** The most a count is compared with for it to be counted only so far. */
const MAXIMUM_BOUND = 1000;

/** The non-negative integer a literal is, when it is small; undefined for any other expression. */
function smallInteger(expression: Expression): number | undefined {
  if (!(expression instanceof Literal) || !isIntegerType(expression.value.type)) return undefined;
  const integer = Number(expression.value.value);
  return integer >= 0 && integer <= MAXIMUM_BOUND ? integer : undefined;
}

/** `count(X)` compared with a small literal integer, either way round, as a count that stops when the answer is known; undefined for any other operands. */
function buildCountComparison(left: Expression, right: Expression, operator: ValueOperator): Expression | undefined {
  const leftBound = smallInteger(left);
  const rightBound = smallInteger(right);
  if (left instanceof CountCall && rightBound !== undefined)
    return new CountComparison(left.counted, operator, rightBound);
  if (right instanceof CountCall && leftBound !== undefined)
    return new CountComparison(right.counted, FLIPPED[operator], leftBound);
  return undefined;
}

/** Whether an expression reads nothing of the focus and gives nodes or text, which nodes are compared with as strings, as `'a'` and `$person/@id` do. */
function isInvariantText({ type, reads }: Expression): boolean {
  if (reads !== READS_NOTHING) return false;
  return type.items === 'nodes' || (type.atomicType !== undefined && isStringLike(type.atomicType));
}

/** A general comparison of nodes with nodes or text that read nothing of the focus, either way round; undefined for any other operands. */
function buildNodeStringComparison(
  left: Expression,
  right: Expression,
  operator: ValueOperator
): Expression | undefined {
  if (left.type.items === 'nodes' && isInvariantText(right)) return new NodeStringComparison(left, operator, right);
  if (right.type.items === 'nodes' && isInvariantText(left))
    return new NodeStringComparison(right, FLIPPED[operator], left);
  return undefined;
}

/** A general comparison of nodes with any other value that reads nothing of the focus, either way round; undefined for any other operands. */
function buildNodeValueComparison(
  left: Expression,
  right: Expression,
  operator: ValueOperator,
  casts: CastOptions
): Expression | undefined {
  if (left.type.items === 'nodes' && right.reads === READS_NOTHING)
    return new NodeValueComparison(left, operator, right, casts, WRITTEN_ON_LEFT);
  if (right.type.items === 'nodes' && left.reads === READS_NOTHING)
    return new NodeValueComparison(right, operator, left, casts, WRITTEN_ON_RIGHT);
  return undefined;
}

/** Whether an expression gives at most one string or untyped value, which is compared as text. */
function givesOneTextValue({ type: { cardinality, atomicType } }: Expression): boolean {
  return cardinality !== 'many' && atomicType !== undefined && isTextType(atomicType);
}

/** A general comparison of one string with any value that reads nothing of the focus, either way round; undefined for any other operands. */
function buildStringValueComparison(
  left: Expression,
  right: Expression,
  operator: ValueOperator,
  casts: CastOptions
): Expression | undefined {
  if (givesOneTextValue(left) && right.reads === READS_NOTHING)
    return new StringValueComparison(left, operator, right, casts, WRITTEN_ON_LEFT);
  if (givesOneTextValue(right) && left.reads === READS_NOTHING)
    return new StringValueComparison(right, operator, left, casts, WRITTEN_ON_RIGHT);
  return undefined;
}

/** Builds a comparison: general ones, and a count compared with a literal by any operator that compares values. */
export function buildComparison(syntax: ComparisonSyntax, context: BuildContext): Expression {
  const { operator } = syntax;
  const left = build(syntax.left, context);
  const right = build(syntax.right, context);
  if (operator === 'is' || operator === '<<' || operator === '>>') return new NodeComparison(left, operator, right);
  const general = GENERAL_TO_VALUE[operator];
  const { xpath10Compatible } = context.staticContext;
  const casts = castOptions(context.staticContext);
  if (general !== undefined && xpath10Compatible)
    return new GeneralComparison(left, right, general, casts, xpath10Compatible);
  if (general !== undefined && right instanceof RangeExpression) return new RangeComparison(left, general, right);
  if (general !== undefined && left instanceof RangeExpression)
    return new RangeComparison(right, FLIPPED[general], left);
  const counted = buildCountComparison(left, right, general ?? (operator as ValueOperator));
  if (counted !== undefined) return counted;
  if (general === undefined) return new ValueComparison(left, operator as ValueOperator, right);
  const withText =
    buildNodeStringComparison(left, right, general) ??
    buildNodeValueComparison(left, right, general, casts) ??
    buildStringValueComparison(left, right, general, casts);
  return withText ?? new GeneralComparison(left, right, general, casts, xpath10Compatible);
}

/** Builds `a and b` and `a or b`. */
export function buildLogical(syntax: LogicalSyntax, context: BuildContext): Expression {
  const left = build(syntax.left, context);
  const right = build(syntax.right, context);
  return new LogicalExpression(syntax.operator, left, right);
}

/** Builds `if (condition) then a else b`. */
export function buildIf(syntax: IfSyntax, context: BuildContext): Expression {
  const condition = build(syntax.condition, context);
  return new IfExpression(condition, build(syntax.thenExpression, context), build(syntax.elseExpression, context));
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

/** Builds `a || b`. */
export function buildStringConcatenation(syntax: StringConcatenationSyntax, context: BuildContext): Expression {
  return new StringConcatenation(build(syntax.left, context), build(syntax.right, context));
}

/** Builds `a union b`, `a intersect b` and `a except b`. */
export function buildSetOperation(syntax: SetOperationSyntax, context: BuildContext): Expression {
  return new SetOperation(build(syntax.left, context), syntax.operator, build(syntax.right, context));
}

/** Builds `a ! b`: `b` is built with an item of `a` as its focus. */
export function buildSimpleMap(syntax: SimpleMapSyntax, context: BuildContext): Expression {
  const left = build(syntax.left, context);
  const { built: right, slots } = context.buildRepeated(context.depth, () =>
    context.withFocusType(withCardinality(left.type, 'one'), () => build(syntax.right, context))
  );
  return new SimpleMap(left, right, slots);
}
