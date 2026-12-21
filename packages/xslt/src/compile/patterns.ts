import { ANY_KIND, type ExpandedName, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import {
  type AxisStepSyntax,
  expandedKey,
  type ExpressionSyntax,
  type NodeTestSyntax,
  resolveElementName,
} from '@exemplarjs/xpath/internal';
import { computeIfAbsent } from '@/runtime/core';
import {
  AnyAlternativeMatcher,
  CurrentItemMatcher,
  NodePatternMatcher,
  PredicatePatternMatcher,
  RecoveringMatcher,
} from '@/runtime/patterns/matchers';
import { canMatch } from '@/runtime/patterns/pattern-router';
import {
  ANY_ITEM_KIND,
  ANY_NODE_KIND,
  isSameName,
  type KeyCondition,
  type Matcher,
  NO_KEY_CONDITIONS,
  type PatternTarget,
  type RoutedPattern,
  TREE_NODE_KIND,
} from '@/runtime/patterns/patterns';
import type { Frame } from './frame.ts';
import { keyReadsOf } from './key-attributes.ts';
import { compileNodePattern } from './node-patterns.ts';
import { PatternCompiler, type PatternPredicate } from './pattern-compiler.ts';
import { parsePattern, splitFilter } from './pattern-syntax.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, DOCUMENT, ELEMENT, NAMESPACE } = NodeKind;

/** The default priorities of patterns (XSLT 3.0 §6.5). */
export const DEFAULT_PRIORITY = {
  NAME_AND_TYPE: 0.25,
  NAME: 0,
  NAMESPACE_OR_LOCAL: -0.25,
  KIND: -0.5,
  OTHER: 0.5,
  ANY_ITEM: -1,
  PREDICATE_ONLY: 1,
} as const;

/** One alternative of a pattern, compiled: what matches it and what a router can tell of its items, with its default priority. */
export interface CompiledPattern extends RoutedPattern {
  readonly priority: number;
}

/** The default priority of a pattern that is one node test. */
function nodeTestPriority(test: NodeTestSyntax): number {
  if (test.kind === 'name-test') return DEFAULT_PRIORITY.NAME;
  if (test.kind === 'namespace-test' || test.kind === 'local-name-test') return DEFAULT_PRIORITY.NAMESPACE_OR_LOCAL;
  if (test.kind === 'processing-instruction-test' && test.target !== undefined) return DEFAULT_PRIORITY.NAME;
  // A document test is as specific as the test of its element.
  if (test.kind === 'document-test' && test.elementTest !== undefined) return nodeTestPriority(test.elementTest);
  if (test.kind !== 'element-test' && test.kind !== 'attribute-test') return DEFAULT_PRIORITY.KIND;
  if (test.name !== undefined && test.typeName !== undefined) return DEFAULT_PRIORITY.NAME_AND_TYPE;
  // A type alone is as specific as a name alone.
  return test.name === undefined && test.typeName === undefined ? DEFAULT_PRIORITY.KIND : DEFAULT_PRIORITY.NAME;
}

/** The default priority of a pattern that is no union and no predicate pattern. */
function nodePatternPriority(expression: ExpressionSyntax): number {
  if (expression.kind === 'root') return DEFAULT_PRIORITY.KIND;
  if (expression.kind === 'axis-step' && expression.predicates.length === 0)
    return nodeTestPriority(expression.nodeTest);
  // The first operand of `except` and `intersect` gives theirs.
  if (expression.kind === 'set-operation' && expression.operator !== 'union')
    return nodePatternPriority(expression.left);
  return DEFAULT_PRIORITY.OTHER;
}

/**
 * The key conditions of a pattern whose last step is for elements: for each attribute the step's
 * predicates test, those of them that read only that attribute and the element's name, as one test;
 * or one test of the name alone. A condition decides a match when the step is the whole pattern and
 * has no other predicate.
 */
function keyConditionsOf(
  step: AxisStepSyntax,
  isWholePattern: boolean,
  compiler: PatternCompiler
): readonly KeyCondition[] {
  const { predicates } = compiler.compileStep(step);
  const { recovery, source } = compiler;
  const namespaces = source.stylesheet.namespaces(source.element);
  const predicatesWithoutAttribute: PatternPredicate[] = [];
  const byAttribute = new Map<string, { attribute: ExpandedName; predicates: PatternPredicate[] }>();
  const predicatesReadingName = new Set<PatternPredicate>();
  for (const predicate of predicates) {
    const reads = predicate.isCondition ? keyReadsOf(predicate.syntax, namespaces) : undefined;
    // A predicate that reads two attributes is left to the matcher.
    if (reads === undefined || reads.attributes.length > 1) continue;
    if (reads.readsName) predicatesReadingName.add(predicate);
    const [attribute] = reads.attributes;
    if (attribute === undefined) predicatesWithoutAttribute.push(predicate);
    else
      computeIfAbsent(byAttribute, expandedKey(attribute), () => ({ attribute, predicates: [] })).predicates.push(
        predicate
      );
  }
  const isNamed = step.nodeTest.kind === 'name-test' || step.nodeTest.kind === 'any-name-test';
  const canBeWholePattern = isWholePattern && isNamed && step.axis === 'child';
  const toCondition = (
    attribute: ExpandedName | undefined,
    keyPredicates: readonly PatternPredicate[]
  ): KeyCondition => ({
    attribute,
    matcher: new RecoveringMatcher(compiler.createConditionMatcher(keyPredicates), recovery),
    isWholePattern: canBeWholePattern && keyPredicates.length === predicates.length,
    readsName: keyPredicates.some((predicate) => predicatesReadingName.has(predicate)),
  });
  if (byAttribute.size > 0)
    return [...byAttribute.values()].map((group) =>
      toCondition(group.attribute, [...predicatesWithoutAttribute, ...group.predicates])
    );
  return predicatesWithoutAttribute.length > 0
    ? [toCondition(undefined, predicatesWithoutAttribute)]
    : NO_KEY_CONDITIONS;
}

/** What nodes of either of two targets are. */
function unionOfTargets(first: PatternTarget, second: PatternTarget): PatternTarget {
  const name = first.name !== undefined && isSameName(first.name, second.name) ? first.name : undefined;
  if (first.kind === second.kind) return { kind: first.kind, name };
  const isAnyNode = [first, second].some((target) => canMatch(target, ATTRIBUTE) || canMatch(target, NAMESPACE));
  return { kind: isAnyNode ? ANY_NODE_KIND : TREE_NODE_KIND, name: undefined };
}

/** What a pattern's last step, or each side of its last, says its nodes are: their kind, and for a name test of elements their name. */
function patternTargetOf(expression: ExpressionSyntax, compiler: PatternCompiler): PatternTarget {
  if (expression.kind === 'path') return patternTargetOf(expression.steps.at(-1) as ExpressionSyntax, compiler);
  if (expression.kind === 'filter') return patternTargetOf(expression.base, compiler);
  if (expression.kind === 'set-operation') {
    // What `except` and `intersect` select is among what their left side does.
    const left = patternTargetOf(expression.left, compiler);
    return expression.operator === 'union' ? unionOfTargets(left, patternTargetOf(expression.right, compiler)) : left;
  }
  if (expression.kind === 'root') return { kind: DOCUMENT, name: undefined };
  if (expression.kind !== 'axis-step') return { kind: ANY_NODE_KIND, name: undefined };
  return stepTargetOf(expression, compiler);
}

/** What a step says its nodes are: the kind its compiled test lets through, and for a name test of elements its name. */
function stepTargetOf(step: AxisStepSyntax, compiler: PatternCompiler): PatternTarget {
  if (step.axis === 'attribute') return { kind: ATTRIBUTE, name: undefined };
  if (step.axis === 'namespace') return { kind: NAMESPACE, name: undefined };
  const { test } = compiler.compileStep(step);
  const { nodeTest } = step;
  // The name resolves as it did when the step's test was compiled.
  const name = nodeTest.kind === 'name-test' ? resolveElementName(nodeTest.name, compiler.staticContext) : undefined;
  if (test.kind !== ANY_KIND) return { kind: test.kind, name };
  // A child or descendant is never an attribute or namespace node.
  const isTreeNode = step.axis === 'child' || step.axis === 'descendant';
  return { kind: isTreeNode ? TREE_NODE_KIND : ANY_NODE_KIND, name: undefined };
}

/** `.[predicate]...`: any item for which every predicate holds. */
function compilePredicatePattern(expression: ExpressionSyntax, compiler: PatternCompiler): CompiledPattern | undefined {
  const { base, predicates } = splitFilter(expression);
  if (base.kind !== 'context-item') return;
  const conditions = predicates.map((predicate) => compiler.compileExpression(predicate));
  const matcher = new PredicatePatternMatcher(conditions, compiler.focus);
  const priority = predicates.length === 0 ? DEFAULT_PRIORITY.ANY_ITEM : DEFAULT_PRIORITY.PREDICATE_ONLY;
  return { matcher, priority, kind: ANY_ITEM_KIND, name: undefined, keyConditions: NO_KEY_CONDITIONS };
}

/** A matcher of an item that any of some alternatives match. */
function createAnyMatcher(alternatives: readonly CompiledPattern[]): Matcher {
  const [only] = alternatives;
  if (only !== undefined && alternatives.length === 1) return only.matcher;
  return new AnyAlternativeMatcher(alternatives.map((each) => each.matcher));
}

/** Compiles the alternatives of a pattern: the sides of a union, each a rule of its own. */
function compileAlternatives(expression: ExpressionSyntax, compiler: PatternCompiler): CompiledPattern[] {
  if (expression.kind === 'set-operation' && expression.operator === 'union')
    return [...compileAlternatives(expression.left, compiler), ...compileAlternatives(expression.right, compiler)];
  const predicatePattern = compilePredicatePattern(expression, compiler);
  if (predicatePattern !== undefined) return [predicatePattern];
  const matcher = new NodePatternMatcher(compileNodePattern(expression, compiler));
  const last = expression.kind === 'path' ? expression.steps.at(-1) : expression;
  const target = patternTargetOf(expression, compiler);
  const isRouted = target.kind === ELEMENT && last?.kind === 'axis-step';
  const keyConditions = isRouted ? keyConditionsOf(last, last === expression, compiler) : NO_KEY_CONDITIONS;
  return [{ matcher, priority: nodePatternPriority(expression), ...target, keyConditions }];
}

/**
 * Compiles a pattern, such as `chapter/title | appendix//title[1]`, into its alternatives: each
 * with what matches it and its default priority, as each is a rule of its own.
 */
export function compilePattern(
  element: XdmNode,
  text: string,
  attribute: string,
  stylesheet: StylesheetCompiler,
  enclosingFrame?: Frame
): { patterns: CompiledPattern[]; frame: Frame; matcher: Matcher } {
  const compiler = new PatternCompiler({ stylesheet, element, attribute, text }, enclosingFrame);
  const { frame, focus, host, recovery, source, firstSteps } = compiler;
  const compiled = stylesheet.compileInAttribute(element, attribute, () =>
    compileAlternatives(parsePattern(source, firstSteps), compiler)
  );
  focus.frameSize = frame.size;
  const patterns = compiled.map((pattern) => {
    const matcher = new RecoveringMatcher(pattern.matcher, recovery);
    return { ...pattern, matcher: host.currentSlot.isUsed ? new CurrentItemMatcher(matcher) : matcher };
  });
  return { patterns, frame, matcher: createAnyMatcher(patterns) };
}
