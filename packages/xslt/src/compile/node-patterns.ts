import type { DownwardAxis } from '@exemplarjs/xdm/internal';
import type {
  AxisStepSyntax,
  ExpressionSyntax,
  FilterSyntax,
  PathSyntax,
  SetOperationSyntax,
} from '@exemplarjs/xpath/internal';
import { DOCUMENT_TEST } from '@/runtime/patterns/matchers';
import {
  AxisOrigin,
  ConditionsPattern,
  FilterFromOrigin,
  FIRST_CHILD_ORIGIN,
  LeadingFilterPattern,
  ParenthesizedPattern,
  ANCHOR_PATTERN,
  START_PATTERN,
  type NodePattern,
  ParenthesizedSidePattern,
  ParentOrSelfOrigin,
  RootedPattern,
  IntersectExceptPattern,
  StepPattern,
  UnionPattern,
} from '@/runtime/patterns/node-patterns';
import type { OriginTest } from '@/runtime/patterns/patterns';
import type { SelectionTest } from '@/runtime/patterns/predicate-tests';
import type { PatternCompiler } from './pattern-compiler.ts';
import { splitFilter } from './pattern-syntax.ts';

/** Compiles a pattern to what matches its nodes from anywhere. */
export function compileNodePattern(pattern: ExpressionSyntax, compiler: PatternCompiler): NodePattern {
  return compileSubpattern(pattern, START_PATTERN, compiler);
}

/**
 * Compiles part of a pattern, which follows what another matches: each part is matched back from a node to the nodes
 * it is reached from. `prefix` is what is written before it, where that is known.
 */
function compileSubpattern(
  subpattern: ExpressionSyntax,
  before: NodePattern,
  compiler: PatternCompiler,
  prefix?: ExpressionSyntax
): NodePattern {
  switch (subpattern.kind) {
    case 'axis-step': {
      return compileAxisStep(subpattern, before, compiler);
    }
    case 'path': {
      let last = before;
      for (const [index, step] of subpattern.steps.entries())
        last = compileSubpattern(step, last, compiler, index === 0 ? prefix : pathBefore(subpattern, index, prefix));
      return last;
    }
    case 'set-operation': {
      return compileSetOperation(subpattern, before, compiler, prefix);
    }
    case 'filter': {
      return compileFilter(subpattern, before, compiler, prefix);
    }
    default: {
      return compileRootedSubpattern(subpattern, before, compiler, prefix);
    }
  }
}

/** What is written before a step of a path: its steps before it, after what is before the path. */
function pathBefore(path: PathSyntax, index: number, prefix: ExpressionSyntax | undefined): ExpressionSyntax {
  const steps = path.steps.slice(0, index);
  if (prefix !== undefined) steps.unshift(prefix);
  return steps.length === 1 ? (steps[0] as ExpressionSyntax) : { ...path, steps };
}

/** The nodes a subpattern gives in trees other than a root's; undefined when it gives none, or it is not known. */
function createOtherTreesSelection(
  subpattern: ExpressionSyntax | undefined,
  compiler: PatternCompiler
): SelectionTest | undefined {
  if (subpattern === undefined || !canBeRooted(subpattern)) return undefined;
  return compiler.createSelectionTest(subpattern);
}

/** `a[1]`: a node that passes the step's tests, from a node that what is before the step matches. */
function compileAxisStep(step: AxisStepSyntax, before: NodePattern, compiler: PatternCompiler): NodePattern {
  const { axis, test, predicates } = compiler.compileStep(step);
  const predicateTest = compiler.createPredicateTest(step);
  const isDescendantAxis = axis === 'descendant' || axis === 'descendant-or-self';
  const countsFromOrigin = isDescendantAxis && !predicates.every((predicate) => predicate.isCondition);
  if (predicateTest === undefined || !countsFromOrigin) {
    const originPattern = createOrigin(axis, before, compiler.firstSteps.has(step));
    return new StepPattern(axis, test, predicateTest, originPattern);
  }
  // A position among descendants is counted from each node the step is taken from.
  return new StepPattern(axis, test, undefined, new AxisOrigin(axis, before, predicateTest));
}

/** How an axis gives a node from one that what is before its step matches; a first step's from itself too, with no parent. */
function createOrigin(axis: DownwardAxis, before: NodePattern, isFirstStep: boolean): NodePattern {
  // A first child step also gives a node with no parent, from itself or from above it.
  if (before === START_PATTERN && axis === 'child') return FIRST_CHILD_ORIGIN;
  // A first step also gives a node with no parent, from itself (§5.5.3).
  if (isFirstStep && (axis === 'child' || axis === 'attribute' || axis === 'namespace'))
    return new ParentOrSelfOrigin(before);
  return new AxisOrigin(axis, before);
}

/** `a|b`, matched by either side, or `a except b` or `a intersect b`, whose sides are asked about the same origin. */
function compileSetOperation(
  subpattern: SetOperationSyntax,
  before: NodePattern,
  compiler: PatternCompiler,
  prefix: ExpressionSyntax | undefined
): NodePattern {
  if (subpattern.operator === 'union')
    return new UnionPattern(
      compileSubpattern(subpattern.left, before, compiler, prefix),
      compileSubpattern(subpattern.right, before, compiler, prefix)
    );
  const beforeSide = before === START_PATTERN ? START_PATTERN : ANCHOR_PATTERN;
  const left = compileSubpattern(subpattern.left, beforeSide, compiler);
  const sides = new IntersectExceptPattern(
    left,
    compileSubpattern(subpattern.right, beforeSide, compiler),
    subpattern.operator === 'intersect'
  );
  const candidatePattern = beforeSide === before ? left : compileSubpattern(subpattern.left, before, compiler, prefix);
  const origins = createOtherTreesSelection(prefix, compiler);
  const groupPattern = createParenthesizedPattern(subpattern, candidatePattern, before, sides, origins);
  // A side of another group is asked about one origin.
  return beforeSide === before ? new ParenthesizedSidePattern(groupPattern, sides) : groupPattern;
}

/**
 * `(a|b)[1]`: a node its predicates keep of those the subpattern in parentheses gives; conditions ask about the node
 * alone.
 */
function compileFilter(
  subpattern: FilterSyntax,
  before: NodePattern,
  compiler: PatternCompiler,
  prefix: ExpressionSyntax | undefined
): NodePattern {
  const { base, predicates: syntax } = splitFilter(subpattern);
  const predicates = compiler.compilePredicates(syntax);
  const basePattern = compileSubpattern(base, before, compiler, prefix);
  if (predicates.every((predicate) => predicate.isCondition))
    return new ConditionsPattern(basePattern, compiler.createConditionMatcher(predicates));
  const selection = compiler.createSelectionTest(subpattern);
  const origins = createOtherTreesSelection(prefix, compiler);
  if (isRooted(subpattern)) return createParenthesizedPattern(subpattern, basePattern, before, selection, origins);
  const filter = compiler.createPredicateFilter(predicates);
  if (before !== START_PATTERN) {
    const originPattern = compileSubpattern(base, ANCHOR_PATTERN, compiler);
    const originTest = new FilterFromOrigin(originPattern, compiler.createSelectionTest(base), selection, filter);
    return createParenthesizedPattern(subpattern, basePattern, before, originTest, origins);
  }
  const groupPattern = createParenthesizedPattern(subpattern, basePattern, before, selection);
  return new LeadingFilterPattern(groupPattern, basePattern, createOtherTreesSelection(base, compiler), filter);
}

/** Whether a group gives a node from some one origin that what is before it matches. `candidatePattern` is asked first. */
function createParenthesizedPattern(
  subpattern: ExpressionSyntax,
  candidatePattern: NodePattern,
  before: NodePattern,
  originTest: OriginTest,
  originsInOtherTrees?: SelectionTest
): NodePattern {
  // What starts elsewhere gives the same nodes from any origin.
  if (isRooted(subpattern)) return createRootedPattern(before, originTest, originsInOtherTrees);
  // Only a group that starts elsewhere looks for origins in other trees.
  const origins = canBeRooted(subpattern) ? originsInOtherTrees : undefined;
  return new ParenthesizedPattern(candidatePattern, before, originTest, canBeRooted(subpattern), origins);
}

/** `/`, `$nodes` or `id('a')`: a node of the set, which is the same from any origin. */
function compileRootedSubpattern(
  subpattern: ExpressionSyntax,
  before: NodePattern,
  compiler: PatternCompiler,
  prefix: ExpressionSyntax | undefined
): NodePattern {
  const originTest = subpattern.kind === 'root' ? DOCUMENT_TEST : compiler.createSelectionTest(subpattern);
  return createRootedPattern(before, originTest, createOtherTreesSelection(prefix, compiler));
}

/** A part that gives the same nodes from any origin, so long as there is one: any node that what is before it matches. */
function createRootedPattern(
  before: NodePattern,
  originTest: OriginTest,
  originsInOtherTrees: SelectionTest | undefined
): NodePattern {
  const isFirst = before === START_PATTERN || before === ANCHOR_PATTERN;
  return new RootedPattern(isFirst ? undefined : before, originTest, originsInOtherTrees);
}

/** What a subpattern starts with: the first step of a path, the base of a filter, or the subpattern itself. */
function leadingStep(subpattern: ExpressionSyntax): ExpressionSyntax {
  if (subpattern.kind === 'path') return leadingStep(subpattern.steps[0] as ExpressionSyntax);
  if (subpattern.kind === 'filter') return leadingStep(subpattern.base);
  return subpattern;
}

/** Whether a subpattern starts only at the root, at a variable or at a function such as `id()` or `key()`. */
function isRooted(subpattern: ExpressionSyntax): boolean {
  const leading = leadingStep(subpattern);
  if (leading.kind === 'set-operation') return isRooted(leading.left) && isRooted(leading.right);
  return leading.kind !== 'axis-step';
}

/** Whether a subpattern can give a node from an origin that is not an ancestor of it, by starting elsewhere. */
function canBeRooted(subpattern: ExpressionSyntax): boolean {
  const leading = leadingStep(subpattern);
  if (leading.kind !== 'set-operation') return leading.kind !== 'axis-step';
  if (leading.operator === 'union') return canBeRooted(leading.left) || canBeRooted(leading.right);
  return canBeRooted(leading.left) && (leading.operator === 'except' || canBeRooted(leading.right));
}
