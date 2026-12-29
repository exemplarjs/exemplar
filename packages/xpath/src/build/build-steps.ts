import { isIntegerType } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { AttributesOfDescendants } from '@/expressions/navigation/attributes-of-descendants';
import { AxisStep } from '@/expressions/navigation/axis-step';
import { ChildrenOfDescendants } from '@/expressions/navigation/children-of-descendants';
import { FilterExpression } from '@/expressions/navigation/filter-expression';
import { MappedPath } from '@/expressions/navigation/mapped-path';
import { PathExpression } from '@/expressions/navigation/path-expression';
import {
  ConditionPredicate,
  LastPredicate,
  LiteralPositionPredicate,
  PositionalPredicate,
  type Predicate,
} from '@/expressions/navigation/predicate';
import { READS_POSITION_OR_SIZE } from '@/runtime/dynamic-context';
import { compileNodeTest, stepNodeKind } from '@/runtime/node-tests';
import { resolveFunctionName } from '@/static/name-resolution';
import { FN_NAMESPACE, type StaticContext } from '@/static/static-context';
import type { AxisStepSyntax, ExpressionSyntax, FilterSyntax, PathSyntax } from '@/syntax/syntax-tree';
import { mayBeNumeric, nodesOfKind, type StaticType, StaticTypes, withCardinality } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** Whether a predicate is `last()`, which keeps the last item. */
export function isLastCall(syntax: ExpressionSyntax, staticContext: StaticContext): boolean {
  if (syntax.kind !== 'function-call' || syntax.arguments.length > 0) return false;
  const name = resolveFunctionName(syntax.name, staticContext);
  return name.localName === 'last' && name.namespaceURI === FN_NAMESPACE;
}

/** Whether an expression, as a predicate, keeps an item by its truth alone: it reads no position and cannot give a number. */
export function isCondition(expression: Expression): boolean {
  return (expression.reads & READS_POSITION_OR_SIZE) === 0 && !mayBeNumeric(expression.type);
}

/** The position a predicate that is a literal integer picks, or undefined for any other. */
export function literalPosition(syntax: ExpressionSyntax): number | undefined {
  return syntax.kind === 'literal' && isIntegerType(syntax.value.type) ? Number(syntax.value.value) : undefined;
}

/** Builds a predicate over items of a type: a literal position, `last()`, a condition, or any other. */
function buildPredicate(syntax: ExpressionSyntax, context: BuildContext, itemType: StaticType): Predicate {
  const position = literalPosition(syntax);
  if (position !== undefined) return new LiteralPositionPredicate(position);
  if (isLastCall(syntax, context.staticContext)) return new LastPredicate();
  const { built: expression, slots } = context.buildRepeated(context.depth, () =>
    context.withFocusType(withCardinality(itemType, 'one'), () => build(syntax, context))
  );
  return isCondition(expression)
    ? new ConditionPredicate(expression, slots)
    : new PositionalPredicate(expression, slots);
}

/** No conditions, and no predicates. */
const NONE: readonly never[] = [];

/** Builds an axis step: its leading conditions, a literal position after them, and the predicates after that. */
export function buildAxisStep(syntax: AxisStepSyntax, context: BuildContext): AxisStep {
  const { axis } = syntax;
  const test = compileNodeTest(syntax.nodeTest, axis, context.staticContext);
  const isNamedAttribute = axis === 'attribute' && syntax.nodeTest.kind === 'name-test';
  const focus = nodesOfKind('one', stepNodeKind(axis, test));
  const predicates = syntax.predicates.map((predicate) => buildPredicate(predicate, context, focus));
  const conditions: Expression[] = [];
  const cached: number[] = [];
  let index = 0;
  for (let next = predicates[index]; next instanceof ConditionPredicate; next = predicates[++index]) {
    conditions.push(next.expression);
    cached.push(...(next.slots ?? []));
  }
  const conditionSlots = cached.length === 0 ? undefined : cached;
  const positioned = predicates[index];
  const position = positioned instanceof LiteralPositionPredicate ? positioned.position : undefined;
  // A position before the first keeps nothing, so its predicate is all that is left, and no condition is tested.
  if (positioned !== undefined && position !== undefined && position < 1)
    return new AxisStep({
      axis,
      test,
      conditions: NONE,
      position: undefined,
      predicates: [positioned],
      atMostOne: true,
      conditionSlots: undefined,
    });
  if (position !== undefined) index++;
  const atMostOne = position !== undefined || axis === 'self' || axis === 'parent' || isNamedAttribute;
  // Most steps have no predicate, and share the empty lists.
  const leading = conditions.length === 0 ? NONE : conditions;
  const rest = index === predicates.length ? NONE : predicates.slice(index);
  return new AxisStep({ axis, test, conditions: leading, position, predicates: rest, atMostOne, conditionSlots });
}

/** Builds `base[predicate]`. */
export function buildFilter(syntax: FilterSyntax, context: BuildContext): Expression {
  const base = build(syntax.base, context);
  return new FilterExpression(base, buildPredicate(syntax.predicate, context, base.type));
}

/** Whether a step is the `descendant-or-self::node()` that `//` stands for. */
function isAnyDescendantOrSelf(step: ExpressionSyntax | undefined): boolean {
  return (
    step?.kind === 'axis-step' &&
    step.axis === 'descendant-or-self' &&
    step.nodeTest.kind === 'any-kind-test' &&
    step.predicates.length === 0
  );
}

/** The type of the focus of the step after one: a node, when the step gives nodes. */
function focusAfter(step: BuiltStep): StaticType {
  if (isAttributesWithin(step)) return nodesOfKind('one', step.attributesWithin.type.nodeKind);
  return step.type.items === 'nodes' ? nodesOfKind('one', step.type.nodeKind) : StaticTypes.ONE_ITEM;
}

/** `//@a` in a path, to be read from the subtrees of the nodes of the path before it. */
interface AttributesWithin {
  readonly attributesWithin: AxisStep;
}

/** A step of a path as it is built: an expression, or `//@a`, which takes the path before it. */
type BuiltStep = Expression | AttributesWithin;

/** Whether a built step is `//@a`. */
function isAttributesWithin(step: BuiltStep): step is AttributesWithin {
  return !(step instanceof Expression);
}

/**
 * `//` and the step after it as one, which walks the tree once: `//name` as `descendant::name`,
 * `//name[1]` as the children of descendants, and `//@name`, where a step comes before `//`, as
 * the attributes within subtrees; undefined for a step on another axis, or one that may wait for
 * a resource.
 */
function stepOfDescendants(step: AxisStep, hasStepBefore: boolean): BuiltStep | undefined {
  if (step.isAsync) return undefined;
  if (step.axis === 'attribute') return hasStepBefore ? { attributesWithin: step } : undefined;
  if (step.axis !== 'child') return undefined;
  return step.hasOnlyConditions ? step.onAxis('descendant') : new ChildrenOfDescendants(step);
}

/** A path's steps built in turn, each with the one before as its focus, and `//` merged with the step after it where that walks the tree once. */
function buildSteps(syntax: PathSyntax, context: BuildContext): BuiltStep[] {
  const steps: BuiltStep[] = [];
  const outerFocus = context.focusType;
  for (let index = 0; index < syntax.steps.length; index++) {
    const before = steps.at(-1);
    context.focusType = before === undefined ? outerFocus : focusAfter(before);
    const step = build(syntax.steps[index] as ExpressionSyntax, context);
    const afterAny = step instanceof AxisStep && isAnyDescendantOrSelf(syntax.steps[index - 1]) ? step : undefined;
    const merged = afterAny === undefined ? undefined : stepOfDescendants(afterAny, index > 1);
    if (merged === undefined) steps.push(step);
    else steps[steps.length - 1] = merged;
  }
  context.focusType = outerFocus;
  return steps;
}

/** Builds `a/b/c`: runs of axis steps as paths on node indexes, `//@a` over the path before it, and any other step as a mapping of the nodes before it. */
export function buildPath(syntax: PathSyntax, context: BuildContext): Expression {
  const steps = buildSteps(syntax, context);
  // The first step is never `//@a`, which needs a step before `//`.
  let path = steps[0] as Expression;
  let run: AxisStep[] = [];
  for (let index = 1; index < steps.length; index++) {
    const step = steps[index] as BuiltStep;
    if (step instanceof AxisStep) {
      run.push(step);
      continue;
    }
    if (run.length > 0) path = new PathExpression(path, run);
    run = [];
    path = isAttributesWithin(step)
      ? new AttributesOfDescendants(path, step.attributesWithin)
      : new MappedPath(path, step);
  }
  return run.length > 0 ? new PathExpression(path, run) : path;
}
