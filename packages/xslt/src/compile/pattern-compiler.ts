import { type DownwardAxis } from '@exemplarjs/xdm/internal';
import {
  type AxisStepSyntax,
  compileNodeTest,
  Expression,
  type ExpressionSyntax,
  isCondition,
  isLastCall,
  literalPosition,
  PositionalPredicate,
  READS_POSITION_OR_SIZE,
  type StaticContext,
  type StepTest,
  SYNCHRONOUS,
} from '@exemplarjs/xpath/internal';
import type { Recovery } from '@/errors';
import { computeIfAbsent } from '@/runtime/core';
import { synchronousExpression } from '@/runtime/expressions/expressions';
import { ANY_ITEM_MATCHER, PredicatePatternMatcher } from '@/runtime/patterns/matchers';
import { PatternFocus } from '@/runtime/patterns/patterns';
import {
  ConditionMatcher,
  PositionalPredicateTest,
  PredicateFilter,
  type PredicateTest,
  SelectionTest,
  SiblingConditions,
  SiblingPositionTest,
  StepSelectionTest,
  UnpositionedPredicatesTest,
} from '@/runtime/patterns/predicate-tests';
import { ExpressionAnalysis } from './expressions.ts';
import { ExpressionHost, Frame, SYNCHRONOUS_CODE } from './frame.ts';
import type { PatternSource } from './pattern-syntax.ts';

/** A predicate of a pattern, compiled: its syntax, its expression, whether it is a condition, and whether it reads its position or size. */
export interface PatternPredicate {
  readonly syntax: ExpressionSyntax;
  readonly expression: Expression;
  readonly isCondition: boolean;
  readonly readsPositionOrSize: boolean;
}

/** A pattern step compiled: its axis, its node test, and its predicates. */
interface CompiledStep {
  readonly axis: DownwardAxis;
  readonly test: StepTest;
  readonly predicates: readonly PatternPredicate[];
}

/** A step's predicates around the one that picks a position, as in `row[@a][1][@b]`. */
interface PositionedPredicates {
  readonly before: readonly PatternPredicate[];
  /** The position counted from the first sibling, or 'last', or any other predicate that is not a condition. */
  readonly position: number | 'last' | PatternPredicate;
  readonly after: readonly PatternPredicate[];
}

/** The functions through which a predicate may read the node being matched, which differs from one match to the next. */
const CURRENT_READERS: ReadonlySet<string> = new Set(['current', 'function-lookup']);

/**
 * Compiles the steps, predicates and expressions of one pattern: it holds where the pattern is written, and what its
 * expressions share, such as their frame and focus.
 */
export class PatternCompiler {
  readonly source: PatternSource;
  /** The static context of its expressions. */
  readonly staticContext: StaticContext;
  readonly frame: Frame;
  /** What XSLT's functions in its expressions see: no instructions around them, and the item being matched as `current()`. */
  readonly host: ExpressionHost;
  /** What makes the focus its expressions are evaluated with. */
  readonly focus: PatternFocus;
  /** Where an error raised while matching is taken as no match. */
  readonly recovery: Recovery;
  /** The first step of each relative path in it, which also gives a node with no parent from itself (XSLT §5.5.3). */
  readonly firstSteps = new Set<AxisStepSyntax>();
  /** Its steps, compiled. */
  readonly #steps = new Map<AxisStepSyntax, CompiledStep>();

  /** The compiler of a pattern in a frame of its own, or in the frame around it, whose variables it may read. */
  constructor(source: PatternSource, enclosingFrame?: Frame) {
    const { stylesheet, element, attribute, text } = source;
    this.source = source;
    this.staticContext = stylesheet.staticContextOf(element, text, attribute);
    // A pattern, and a key's `use` compiled beside it, never waits.
    this.frame = enclosingFrame ?? new Frame(SYNCHRONOUS, SYNCHRONOUS_CODE);
    this.host = ExpressionHost.forPattern(this.frame);
    this.focus = new PatternFocus(enclosingFrame !== undefined);
    this.recovery = {
      location: stylesheet.locationOf(element),
      attribute,
      outcome: 'the pattern does not match the item (XSLT §5.5.4)',
    };
  }

  /** Compiles an expression of the pattern, in its static context; patterns never wait, so its value is needed at once. */
  compileExpression(expression: ExpressionSyntax): Expression {
    const { stylesheet, element, text, attribute } = this.source;
    return synchronousExpression(stylesheet.compileSyntax(element, expression, text, attribute, this.frame, this.host));
  }

  /** Whether a subpattern, evaluated as an expression at an origin, selects a node. */
  createSelectionTest(subpattern: ExpressionSyntax): SelectionTest {
    return new SelectionTest(this.compileExpression(subpattern), this.focus);
  }

  /** Compiles predicates of the pattern. */
  compilePredicates(predicates: readonly ExpressionSyntax[]): PatternPredicate[] {
    return predicates.map((syntax) => {
      const expression = this.compileExpression(syntax);
      const readsPositionOrSize = (expression.reads & READS_POSITION_OR_SIZE) !== 0;
      return { syntax, expression, isCondition: isCondition(expression), readsPositionOrSize };
    });
  }

  /** A step, compiled once: its node test, then its predicates, in the order they are written. */
  compileStep(step: AxisStepSyntax): CompiledStep {
    return computeIfAbsent(this.#steps, step, () => {
      const test = compileNodeTest(step.nodeTest, step.axis, this.staticContext);
      // A pattern's steps are on these axes alone.
      return { axis: step.axis as DownwardAxis, test, predicates: this.compilePredicates(step.predicates) };
    });
  }

  /** Predicates that read no position as a test of an item: whether each holds with the item as the focus. */
  createConditionMatcher(predicates: readonly PatternPredicate[]): ConditionMatcher {
    return new ConditionMatcher(
      predicates.map(({ expression }) => expression),
      this.focus
    );
  }

  /** Predicates applied in turn as a filter expression applies them: whether they keep a node of some nodes in document order. */
  createPredicateFilter(predicates: readonly PatternPredicate[]): PredicateFilter {
    const filters = predicates.map(({ expression }) => new PositionalPredicate(expression));
    return new PredicateFilter(filters, this.focus);
  }

  /** A step's predicates as a test of a node: by truth alone where no predicate reads a position, otherwise by its position among the nodes the step selects from its origin. */
  createPredicateTest(step: AxisStepSyntax): PredicateTest | undefined {
    const { test, predicates } = this.compileStep(step);
    if (predicates.length === 0) return;
    const index = predicates.findIndex((predicate) => !predicate.isCondition);
    if (index === -1) return this.createConditionMatcher(predicates);
    const positionedPredicates = this.#splitAtPosition(step, predicates, index);
    const { focus } = this;
    if (positionedPredicates !== undefined) {
      const { position } = positionedPredicates;
      const conditions = this.#siblingConditionsOf(positionedPredicates, test);
      if (typeof position !== 'object') return new SiblingPositionTest(conditions, position);
      const memoKey = this.#areInvariant(positionedPredicates.before) ? {} : undefined;
      return new PositionalPredicateTest(conditions, position.expression, focus, memoKey);
    }
    const expressions = predicates.map(({ expression }) => expression);
    // A step on the self axis selects only the node, the first of one, as a node with no origin is selected.
    const predicateMatcher = new PredicatePatternMatcher(expressions, focus);
    const positionalTest =
      step.axis === 'self' ? predicateMatcher : new StepSelectionTest(predicateMatcher, this.createSelectionTest(step));
    if (predicates.some((predicate) => predicate.readsPositionOrSize)) return positionalTest;
    return new UnpositionedPredicatesTest(expressions, focus, positionalTest);
  }

  /** A child step's predicates around the first, at `index`, that is not a condition, the others reading no position; undefined for any other step. */
  #splitAtPosition(
    step: AxisStepSyntax,
    predicates: readonly PatternPredicate[],
    index: number
  ): PositionedPredicates | undefined {
    if (step.axis !== 'child') return undefined;
    const positionalPredicate = predicates[index] as PatternPredicate;
    const position = isLastCall(positionalPredicate.syntax, this.staticContext)
      ? 'last'
      : (literalPosition(positionalPredicate.syntax) ?? positionalPredicate);
    const after = predicates.slice(index + 1);
    if (!after.every((predicate) => predicate.isCondition)) return undefined;
    return { before: predicates.slice(0, index), position, after };
  }

  /** The conditions around a position in a step's predicates. */
  #siblingConditionsOf({ before, after }: PositionedPredicates, test: StepTest): SiblingConditions {
    const predicatesBefore = before.length === 0 ? undefined : this.createConditionMatcher(before);
    const predicatesAfter = after.length === 0 ? ANY_ITEM_MATCHER : this.createConditionMatcher(after);
    return new SiblingConditions(test, predicatesBefore, predicatesAfter);
  }

  /**
   * Whether conditions keep the same nodes whichever node is being matched: they read no local
   * variable, and neither `current()` nor a function item that might.
   */
  #areInvariant(conditions: readonly PatternPredicate[]): boolean {
    const { stylesheet, element } = this.source;
    return conditions.every(({ syntax }) => {
      if (this.focus.readsLocalVariables) return false;
      const { functions, dynamicCalls } = new ExpressionAnalysis(syntax, stylesheet.namespaces(element));
      return dynamicCalls.length === 0 && !functions.some(({ localName }) => CURRENT_READERS.has(localName));
    });
  }
}
