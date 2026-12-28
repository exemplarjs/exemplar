import { XPathErrorCode } from '@/api/xpath-exception';
import { CachedExpression } from '@/expressions/control/cached-expression';
import { IfExpression } from '@/expressions/control/if-expression';
import { LetExpression } from '@/expressions/control/let-expression';
import type { Expression } from '@/expressions/expression';
import { AxisStep } from '@/expressions/navigation/axis-step';
import { RootExpression } from '@/expressions/navigation/root-expression';
import { LogicalExpression } from '@/expressions/operators/logical-expression';
import { SetOperation } from '@/expressions/operators/set-operation';
import { StringConcatenation } from '@/expressions/operators/string-concatenation';
import { CurlyArrayConstructor } from '@/expressions/structures/curly-array-constructor';
import { Lookup } from '@/expressions/structures/lookup';
import { MapConstructor } from '@/expressions/structures/map-constructor';
import { SquareArrayConstructor } from '@/expressions/structures/square-array-constructor';
import { InstanceOf } from '@/expressions/types/instance-of';
import { TreatAs } from '@/expressions/types/treat-as';
import { ContextItem } from '@/expressions/values/context-item';
import { Literal } from '@/expressions/values/literal';
import { SequenceConstructor } from '@/expressions/values/sequence-constructor';
import { VariableReference } from '@/expressions/values/variable-reference';
import { READS_NOTHING, READS_ROOT } from '@/runtime/dynamic-context';
import { resolvePlainName } from '@/static/name-resolution';
import { expandedKey, type StaticContext } from '@/static/static-context';
import { compileSequenceType } from '@/static/type-resolution';
import type { ExpressionSyntax, SyntaxCompilers, VariableReferenceSyntax } from '@/syntax/syntax-tree';
import { buildFor, buildLet, buildQuantified } from './build-bindings.ts';
import { buildFunctionCall } from './build-calls.ts';
import { BuildContext, StaticProperties, type RepeatedRegion, type VariableScope } from './build-context.ts';
import { buildDynamicCall, buildInlineFunction, buildNamedFunctionReference } from './build-functions.ts';
import { buildArithmetic, buildComparison, buildRange, buildSimpleMap, buildUnary } from './build-operators.ts';
import { buildAxisStep, buildFilter, buildPath } from './build-steps.ts';
import { buildCast } from './build-types.ts';

/** Builds `$name`: a read of the slot of the nearest binding or the host's variable, else the host's outer variable; XPST0008 for none. */
function buildVariableReference(syntax: VariableReferenceSyntax, context: BuildContext): Expression {
  const { staticContext } = context;
  const key = expandedKey(resolvePlainName(syntax.name, staticContext));
  const variable = context.findVariable(key);
  if (variable !== undefined) return new VariableReference(variable.slot, variable.type);
  const outer = staticContext.findOuterVariable?.(key);
  if (outer === undefined)
    return staticContext.fail(
      XPathErrorCode.UNDECLARED_NAME,
      `The variable $${syntax.name.localName} is not declared`,
      syntax
    );
  if (outer.isAsync) context.staticProperties.isAsync = true;
  return outer;
}

/** The builder for each kind of expression, its parts built by `build`. */
const KIND_BUILDERS: SyntaxCompilers<ExpressionSyntax, BuildContext, Expression> = {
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
  'string-concatenation': (syntax, context) =>
    new StringConcatenation(build(syntax.left, context), build(syntax.right, context)),
  'set-operation': (syntax, context) => {
    const left = build(syntax.left, context);
    const right = build(syntax.right, context);
    const isUnionOfSteps = syntax.operator === 'union' && left instanceof AxisStep && right instanceof AxisStep;
    const mergedStep = isUnionOfSteps ? left.unionWith(right) : undefined;
    return mergedStep ?? new SetOperation(left, syntax.operator, right);
  },
  comparison: buildComparison,
  arithmetic: buildArithmetic,
  unary: buildUnary,
  logical: (syntax, context) =>
    new LogicalExpression(syntax.operator, build(syntax.left, context), build(syntax.right, context)),
  if: (syntax, context) =>
    new IfExpression(
      [build(syntax.condition, context)],
      [build(syntax.thenExpression, context)],
      build(syntax.elseExpression, context)
    ),
  some: buildQuantified,
  every: buildQuantified,
  for: buildFor,
  let: buildLet,
  'instance-of': (syntax, context) =>
    new InstanceOf(build(syntax.operand, context), compileSequenceType(syntax.type, context.staticContext)),
  'treat-as': (syntax, context) =>
    new TreatAs(build(syntax.operand, context), compileSequenceType(syntax.type, context.staticContext)),
  'castable-as': buildCast,
  'cast-as': buildCast,
  'function-call': buildFunctionCall,
  'dynamic-call': buildDynamicCall,
  'named-function-reference': buildNamedFunctionReference,
  'inline-function': buildInlineFunction,
  'map-constructor': (syntax, context) =>
    new MapConstructor(
      syntax.entries.map((entry) => ({ key: build(entry.key, context), value: build(entry.value, context) }))
    ),
  'square-array-constructor': (syntax, context) =>
    new SquareArrayConstructor(syntax.members.map((member) => build(member, context))),
  'curly-array-constructor': (syntax, context) => new CurlyArrayConstructor(build(syntax.content, context)),
  lookup: (syntax, context) =>
    new Lookup(build(syntax.base, context), syntax.key === '*' ? undefined : build(syntax.key, context)),
};

/** Whether caching an expression's value saves anything: not for a literal, a variable, or a sequence or call of nothing more. */
function isCacheable(syntax: ExpressionSyntax): boolean {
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
      return syntax.items.some((item) => isCacheable(item));
    }
    case 'unary': {
      return isCacheable(syntax.operand);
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
  if (expression.reads === READS_NOTHING && !isCacheable(syntax)) return expression;
  const slot = context.slotCount++;
  region.slots.push(slot);
  return new CachedExpression(expression, slot);
}

/**
 * The kinds of expression that keep a part that may wait where it is, and wait for it themselves:
 * they bind variables, change the focus, or choose what to evaluate, so the part is not evaluated
 * once, in the expression's own focus, whatever happens.
 */
const AWAITS_OWN_SUBEXPRESSIONS: ReadonlySet<ExpressionSyntax['kind']> = new Set([
  'for',
  'let',
  'some',
  'every',
  'if',
  'logical',
  'path',
  'axis-step',
  'filter',
  'simple-map',
  'inline-function',
]);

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
  // The table pairs each kind with its node type, which TypeScript cannot correlate through the union.
  const buildKind = KIND_BUILDERS[syntax.kind] as (syntax: ExpressionSyntax, context: BuildContext) => Expression;
  const outer = context.staticProperties;
  const properties = new StaticProperties(!AWAITS_OWN_SUBEXPRESSIONS.has(syntax.kind));
  context.staticProperties = properties;
  const expression = buildKind(syntax, context);
  context.staticProperties = outer;
  expression.start ??= syntax.start;
  const { isAsync, preventsCaching, maxBindingDepth, hoistedBindings } = properties;
  const built = hoistedBindings === undefined ? expression : new LetExpression(hoistedBindings, expression);
  built.isAsync = isAsync;
  outer.isAsync ||= isAsync;
  outer.preventsCaching ||= preventsCaching;
  outer.maxBindingDepth = Math.max(outer.maxBindingDepth, maxBindingDepth);
  const { region } = context;
  if (region !== undefined && !isAsync && !preventsCaching && maxBindingDepth <= region.depth)
    return cachedInRegion(built, syntax, region, context);
  if (!isAsync || !outer.hoistsAsync) return built;
  const slot = context.slotCount++;
  outer.hoistedBindings ??= [];
  outer.hoistedBindings.push({ expression: built, slot });
  return new VariableReference(slot, built.type);
}

/** What building an expression gives a host: the expression and how many slots it needs. */
export interface BuiltExpression {
  readonly expression: Expression;
  readonly slotCount: number;
  /** The absolute URIs of the resources it names as literals, which asynchronous evaluation fetches together first. */
  readonly resourceURIs: readonly string[];
}

/**
 * Builds an expression for a host, in its static context, with the host's variables in `scope`
 * and its slots before `slotCount`.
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
