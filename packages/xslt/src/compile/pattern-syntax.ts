import type { XdmNode } from '@exemplarjs/xdm';
import { DOWNWARD_AXES } from '@exemplarjs/xdm/internal';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import { XPathException } from '@exemplarjs/xpath';
import { type AxisStepSyntax, type ExpressionSyntax, FN_NAMESPACE, spanOf } from '@exemplarjs/xpath/internal';
import { ExpressionAnalysis } from './expressions.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

/** An `isPattern` argument for a whole pattern. */
const WHOLE_PATTERN = true;
/** An `isPattern` argument for a subpattern. */
const SUBPATTERN = false;

/** The error for text that is not a pattern. */
const NOT_A_PATTERN = 'XTSE0340';

/** The error an expression's syntax gives, which in a pattern is XTSE0340. */
const SYNTAX_ERROR = 'XPST0003';

/** The axes a step of a pattern may be on (XSLT §5.5.2): those that lead down from a node, or stay on it. */
const PATTERN_AXES: ReadonlySet<string> = new Set(DOWNWARD_AXES);

/** The functions a pattern may start from, each with arguments that are literals or variables. */
const ROOTED_FUNCTIONS: ReadonlySet<string> = new Set(['doc', 'id', 'element-with-id', 'key', 'root']);

/**
 * The functions of the standard namespace a pattern cannot call or name, as no group or merge is in force where
 * it is matched, with the error for each.
 */
const GROUP_FUNCTIONS: ReadonlyMap<string, string> = new Map([
  ['current-group', 'XTSE1060'],
  ['current-grouping-key', 'XTSE1070'],
  ['current-merge-group', 'XTSE3470'],
  ['current-merge-key', 'XTSE3500'],
]);

/** Whether an expression can be a step of a pattern; only one that may be rooted can be the root, a variable or a call. */
function isPatternStep(step: ExpressionSyntax, mayBeRooted: boolean): boolean {
  if (step.kind === 'root' || step.kind === 'variable-reference') return mayBeRooted;
  if (step.kind === 'axis-step') return PATTERN_AXES.has(step.axis);
  if (step.kind === 'filter') return isPatternStep(step.base, mayBeRooted);
  if (step.kind === 'set-operation' || step.kind === 'path') return isPattern(step, SUBPATTERN);
  if (step.kind !== 'function-call') return false;
  const { name } = step;
  // A call written with an arrow starts with its first argument, and is no call a pattern takes.
  if (step.start !== name.start) return false;
  // The name is the standard function's, unprefixed or in braces; root() takes no argument.
  const isStandard = name.namespaceURI === FN_NAMESPACE || (name.prefix === '' && name.namespaceURI === undefined);
  const hasAllowedArity = name.localName !== 'root' || step.arguments.length === 0;
  const isRootedCall = isStandard && ROOTED_FUNCTIONS.has(name.localName) && hasAllowedArity;
  // Each argument is a literal or a variable.
  const hasAllowedArguments = step.arguments.every(
    (argument) => argument.kind === 'literal' || argument.kind === 'variable-reference'
  );
  return mayBeRooted && isRootedCall && hasAllowedArguments;
}

/** The predicates of a filter expression, in order, and the expression they filter. */
export function splitFilter(expression: ExpressionSyntax): { base: ExpressionSyntax; predicates: ExpressionSyntax[] } {
  const predicates: ExpressionSyntax[] = [];
  let base = expression;
  while (base.kind === 'filter') {
    predicates.unshift(base.predicate);
    base = base.base;
  }
  return { base, predicates };
}

/**
 * A pattern's expression with the first step of each relative path in it added to `firstSteps` (XSLT §5.5.3): one that
 * starts the pattern or a side of an operator, or one in parentheses after a step. Such a step that is a document test
 * with no axis is on the self axis.
 */
function markFirstSteps(expression: ExpressionSyntax, firstSteps: Set<AxisStepSyntax>): ExpressionSyntax {
  switch (expression.kind) {
    case 'axis-step': {
      // A step with no axis written starts where its node test does.
      const isBare = expression.start === expression.nodeTest.start;
      const step: AxisStepSyntax =
        isBare && expression.nodeTest.kind === 'document-test' ? { ...expression, axis: 'self' } : expression;
      firstSteps.add(step);
      return step;
    }
    case 'path': {
      const steps = expression.steps.map((step, index) =>
        startsPath(step, index) ? markFirstSteps(step, firstSteps) : step
      );
      return { ...expression, steps };
    }
    case 'filter': {
      return { ...expression, base: markFirstSteps(expression.base, firstSteps) };
    }
    case 'set-operation': {
      const left = markFirstSteps(expression.left, firstSteps);
      return { ...expression, left, right: markFirstSteps(expression.right, firstSteps) };
    }
    default: {
      return expression;
    }
  }
}

/** Whether an expression is a predicate pattern, `.` with any predicates. */
const isPredicatePattern = (expression: ExpressionSyntax): boolean =>
  splitFilter(expression).base.kind === 'context-item';

/** Whether a step of a path, at an index, starts a relative path: it is the first, or in parentheses. */
function startsPath(step: ExpressionSyntax, index: number): boolean {
  return index === 0 || isInParentheses(step);
}

/** Whether an expression, or the base of its predicates at some depth, is written in parentheses. */
function isInParentheses(expression: ExpressionSyntax): boolean {
  return expression.inParentheses === true || (expression.kind === 'filter' && isInParentheses(expression.base));
}

/**
 * Whether an expression has the form of a pattern (XSLT §5.5.2); a predicate pattern is one only as the whole pattern.
 * A step in parentheses holds a pattern of its own, so it may be rooted as a first step may.
 */
function isPattern(expression: ExpressionSyntax, isWholePattern: boolean): boolean {
  if (expression.kind === 'set-operation')
    return isPattern(expression.left, SUBPATTERN) && isPattern(expression.right, SUBPATTERN);
  if (isPredicatePattern(expression)) return isWholePattern;
  const steps = expression.kind === 'path' ? expression.steps : [expression];
  return steps.every((step, index) => isPatternStep(step, startsPath(step, index)));
}

/** Where a pattern is written: the compiler of its stylesheet, the element and attribute it is written on, and its text. */
export interface PatternSource {
  readonly stylesheet: StylesheetCompiler;
  readonly element: XdmNode;
  readonly attribute: string;
  readonly text: string;
}

/**
 * Parses a pattern written on an element, adding the first step of each relative path in it to `firstSteps`; XTSE0340
 * for text that is not an expression, or an expression that is not a pattern.
 */
export function parsePattern(
  { stylesheet, element, text, attribute }: PatternSource,
  firstSteps: Set<AxisStepSyntax>
): ExpressionSyntax {
  let expression: ExpressionSyntax;
  try {
    expression = stylesheet.parse(text);
  } catch (error) {
    if (error instanceof XPathException && error.code === SYNTAX_ERROR)
      throw ErrorFactory.create(
        XPathException,
        NOT_A_PATTERN,
        error.description,
        spanOf(error),
        text,
        undefined,
        error
      );
    throw error;
  }
  const { functions } = new ExpressionAnalysis(expression, stylesheet.namespaces(element));
  for (const { namespaceURI, localName } of functions) {
    const code = namespaceURI === FN_NAMESPACE ? GROUP_FUNCTIONS.get(localName) : undefined;
    if (code !== undefined) stylesheet.fail(code, `${localName}() cannot be used in a pattern`, element, attribute);
  }
  const isParenthesizedPredicate = isInParentheses(expression) && isPredicatePattern(expression);
  if (isParenthesizedPredicate || !isPattern(expression, WHOLE_PATTERN))
    stylesheet.fail(NOT_A_PATTERN, `"${text}" is not a pattern`, element, attribute);
  return markFirstSteps(expression, firstSteps);
}
