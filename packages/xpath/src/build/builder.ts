import { CachedExpression } from '@/expressions/control/cached-expression';
import { LetExpression } from '@/expressions/control/let-expression';
import type { Expression } from '@/expressions/expression';
import { RootExpression } from '@/expressions/navigation/root-expression';
import { ContextItem } from '@/expressions/values/context-item';
import { Literal } from '@/expressions/values/literal';
import { SequenceConstructor } from '@/expressions/values/sequence-constructor';
import { VariableReference } from '@/expressions/values/variable-reference';
import { READS_NOTHING, READS_ROOT } from '@/runtime/dynamic-context';
import { resolvePlainName } from '@/static/name-resolution';
import { expandedKey, type StaticContext } from '@/static/static-context';
import type { ExpressionSyntax, VariableReferenceSyntax } from '@/syntax/syntax-tree';
import { buildFor, buildLet, buildQuantified } from './build-bindings.ts';
import { buildFunctionCall } from './build-calls.ts';
import { BuildContext, type RepeatedRegion, type VariableScope } from './build-context.ts';
import { buildDynamicCall, buildInlineFunction, buildNamedFunctionReference } from './build-functions.ts';
import {
  buildArithmetic,
  buildComparison,
  buildIf,
  buildLogical,
  buildRange,
  buildSetOperation,
  buildSimpleMap,
  buildStringConcatenation,
  buildUnary,
} from './build-operators.ts';
import { buildAxisStep, buildFilter, buildPath } from './build-steps.ts';
import { buildCurlyArray, buildLookup, buildMapConstructor, buildSquareArray } from './build-structures.ts';
import { buildCast, buildInstanceOf, buildTreatAs } from './build-types.ts';
import { undeclaredVariable } from './static-errors.ts';

/** Builds `$name`: a read of the slot of the nearest binding, or of the declared variable; XPST0008 for neither. */
function buildVariableReference(syntax: VariableReferenceSyntax, context: BuildContext): Expression {
  const { staticContext } = context;
  const key = expandedKey(resolvePlainName(syntax.name, staticContext));
  const variable = context.findVariable(key);
  if (variable !== undefined) return new VariableReference(variable.slot, variable.type);
  const outer = staticContext.findOuterVariable?.(key);
  if (outer === undefined) return undeclaredVariable(syntax.name, syntax, staticContext);
  if (outer.isAsync) context.isAsync = true;
  return outer;
}

/** A builder for one kind of expression, given the syntax node narrowed to that kind. */
type KindBuilders = {
  readonly [K in ExpressionSyntax['kind']]: (
    syntax: Extract<ExpressionSyntax, { kind: K }>,
    context: BuildContext
  ) => Expression;
};

/** The builder for each kind of expression, its parts built by `build`. */
const KIND_BUILDERS: KindBuilders = {
  literal: (syntax) => new Literal(syntax.value),
  'context-item': (_, context) => new ContextItem(context.focusType),
  'variable-reference': buildVariableReference,
  root: () => new RootExpression(),
  sequence: (syntax, context) => new SequenceConstructor(syntax.items.map((item) => build(item, context))),
  'axis-step': buildAxisStep,
  path: buildPath,
  filter: buildFilter,
  'simple-map': buildSimpleMap,
  range: buildRange,
  'string-concatenation': buildStringConcatenation,
  'set-operation': buildSetOperation,
  comparison: buildComparison,
  arithmetic: buildArithmetic,
  unary: buildUnary,
  logical: buildLogical,
  if: buildIf,
  quantified: buildQuantified,
  for: buildFor,
  let: buildLet,
  'instance-of': buildInstanceOf,
  'treat-as': buildTreatAs,
  'castable-as': buildCast,
  'cast-as': buildCast,
  'function-call': buildFunctionCall,
  'static-arrow': buildFunctionCall,
  'dynamic-call': buildDynamicCall,
  'dynamic-arrow': buildDynamicCall,
  'named-function-reference': buildNamedFunctionReference,
  'inline-function': buildInlineFunction,
  'map-constructor': buildMapConstructor,
  'square-array-constructor': buildSquareArray,
  'curly-array-constructor': buildCurlyArray,
  lookup: buildLookup,
  'unary-lookup': buildLookup,
};

/** Whether caching an expression's value saves anything: not for a literal, a variable, or a sequence or call of nothing more. */
function isWorthCaching(syntax: ExpressionSyntax): boolean {
  switch (syntax.kind) {
    case 'literal':
    case 'variable-reference':
    case 'context-item':
    case 'named-function-reference': {
      return false;
    }
    case 'function-call': {
      return syntax.arguments.length > 0;
    }
    case 'sequence': {
      return syntax.items.some((item) => isWorthCaching(item));
    }
    case 'unary': {
      return isWorthCaching(syntax.operand);
    }
    default: {
      return true;
    }
  }
}

/**
 * An expression that reads nothing that changes inside the predicate or loop body being built,
 * cached for it when that saves anything: it reads of its focus at most the root of its tree, and
 * is more than a literal or a variable.
 */
function cachedInRegion(
  expression: Expression,
  syntax: ExpressionSyntax,
  region: RepeatedRegion,
  context: BuildContext
): Expression {
  const isSameInTree = (expression.reads & ~READS_ROOT) === READS_NOTHING;
  if (!isSameInTree) return expression;
  if (expression.reads === READS_NOTHING && !isWorthCaching(syntax)) return expression;
  const slot = context.slotCount++;
  region.slots.push(slot);
  return new CachedExpression(expression, slot);
}

/**
 * The kinds of expression that keep a part that may wait where it is, and wait for it themselves:
 * they bind variables, change the focus, or choose what to evaluate, so the part is not evaluated
 * once, in the expression's own focus, whatever happens.
 */
const KEEPS_ASYNC_PARTS: ReadonlySet<ExpressionSyntax['kind']> = new Set([
  'for',
  'let',
  'quantified',
  'if',
  'logical',
  'path',
  'axis-step',
  'filter',
  'simple-map',
  'inline-function',
]);

/** Builds an expression by its kind, with the parts of it that may wait taken out into a `let` around it. */
function buildWithHoisting(syntax: ExpressionSyntax, context: BuildContext): Expression {
  // The table pairs each kind with its node type, which TypeScript cannot correlate through the union.
  const buildKind = KIND_BUILDERS[syntax.kind] as (syntax: ExpressionSyntax, context: BuildContext) => Expression;
  const outerHoists = context.hoists;
  const outerHoisted = context.hoisted;
  context.hoists = !KEEPS_ASYNC_PARTS.has(syntax.kind);
  context.hoisted = undefined;
  const expression = buildKind(syntax, context);
  const { hoisted } = context;
  context.hoists = outerHoists;
  context.hoisted = outerHoisted;
  return hoisted === undefined ? expression : new LetExpression(hoisted, expression);
}

/**
 * Builds the expression for a syntax tree, in a build context that holds its static context, its
 * variables and the type of its focus. A part that may wait, evaluated once in the focus of the
 * expression around it, is bound by a `let` around that expression, so only the `let` waits.
 *
 * ```ts
 * build(parseXPath('//book[@id]'), context).evaluate(focus); // the books that have an id
 * ```
 */
export function build(syntax: ExpressionSyntax, context: BuildContext): Expression {
  const wasAsync = context.isAsync;
  const wasEachTime = context.isEachTime;
  const deepestBefore = context.deepestBinding;
  context.isAsync = false;
  context.isEachTime = false;
  context.deepestBinding = 0;
  const built = buildWithHoisting(syntax, context);
  const { isAsync, isEachTime, deepestBinding, region } = context;
  context.isAsync = wasAsync || isAsync;
  context.isEachTime = wasEachTime || isEachTime;
  if (deepestBefore > deepestBinding) context.deepestBinding = deepestBefore;
  built.isAsync = isAsync;
  if (region !== undefined && !isAsync && !isEachTime && deepestBinding <= region.depth)
    return cachedInRegion(built, syntax, region, context);
  if (!isAsync || !context.hoists) return built;
  const slot = context.slotCount++;
  context.hoisted ??= [];
  context.hoisted.push({ expression: built, slot });
  return new VariableReference(slot, built.type);
}

/** What building an expression gives a host: the expression, how many slots it needs, and the resources it names as literals. */
export interface BuiltExpression {
  readonly expression: Expression;
  readonly slotCount: number;
  readonly resourceURIs: readonly string[];
}

/**
 * Builds an expression for a host, in its static context, with the host's variables in `scope`
 * and the declared variables taking the slots before `slotCount`.
 */
export function buildExpression(
  syntax: ExpressionSyntax,
  staticContext: StaticContext,
  slotCount: number,
  scope?: VariableScope
): BuiltExpression {
  const context = new BuildContext(staticContext, slotCount, scope);
  const expression = build(syntax, context);
  return { expression, slotCount: context.slotCount, resourceURIs: context.resourceURIs };
}
