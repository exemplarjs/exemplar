import { ForExpression } from '@/expressions/control/for-expression';
import { LetExpression } from '@/expressions/control/let-expression';
import { QuantifiedExpression } from '@/expressions/control/quantified-expression';
import type { Binding, Expression } from '@/expressions/expression';
import { resolvePlainName } from '@/static/name-resolution';
import { expandedKey } from '@/static/static-context';
import type {
  ExpressionSyntax,
  ForSyntax,
  LetSyntax,
  QuantifiedSyntax,
  VariableBindingSyntax,
} from '@/syntax/syntax-tree';
import { withCardinality } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** What a binding gives its variable: one item at a time, as `for` and the quantifiers bind, or the whole value, as `let` does. */
type Bound = 'items' | 'value';

/** Builds a binding's expression, then brings its variable into scope; returns the expression and the variable's slot. */
function bindEach(binding: VariableBindingSyntax, context: BuildContext, bound: Bound): Binding {
  const expression = build(binding.expression, context);
  const key = expandedKey(resolvePlainName(binding.name, context.staticContext));
  // A `for` or a quantifier binds one item at a time; a `let` binds the whole value.
  const type = bound === 'items' ? withCardinality(expression.type, 'one') : expression.type;
  return { expression, slot: context.bind(key, type) };
}

/** Takes the variables of so many bindings out of scope. */
function unbindEach(context: BuildContext, count: number): void {
  for (let left = count; left > 0; left--) context.unbind();
}

/**
 * Builds the bindings and the body of a loop over items. The first binding's sequence is evaluated
 * once; the others and the body are evaluated for each item, so what in them reads no variable of
 * the loop is cached, in slots the loop clears as it starts.
 */
function buildLoop(bindingList: readonly VariableBindingSyntax[], bodySyntax: ExpressionSyntax, context: BuildContext) {
  const outerDepth = context.depth;
  const [first, ...rest] = bindingList as readonly [VariableBindingSyntax, ...VariableBindingSyntax[]];
  const bindings = [bindEach(first, context, 'items')];
  const { built: body, slots } = context.buildRepeated(outerDepth, () => {
    for (const binding of rest) bindings.push(bindEach(binding, context, 'items'));
    return build(bodySyntax, context);
  });
  unbindEach(context, bindings.length);
  return { bindings, body, slots };
}

/** Builds `for $a in A, $b in B return body`: each binding in scope for those after it and for the body. */
export function buildFor(syntax: ForSyntax, context: BuildContext): Expression {
  const { bindings, body, slots } = buildLoop(syntax.bindings, syntax.body, context);
  return new ForExpression(bindings, body, slots);
}

/** Builds `let $a := A, $b := B return body`: each binding in scope for those after it and for the body. */
export function buildLet(syntax: LetSyntax, context: BuildContext): Expression {
  const bindings = syntax.bindings.map((binding) => bindEach(binding, context, 'value'));
  const body = build(syntax.body, context);
  unbindEach(context, bindings.length);
  return new LetExpression(bindings, body);
}

/** Builds `some $a in A satisfies C` and `every $a in A satisfies C`. */
export function buildQuantified(syntax: QuantifiedSyntax, context: BuildContext): Expression {
  const { bindings, body, slots } = buildLoop(syntax.bindings, syntax.condition, context);
  return new QuantifiedExpression(syntax.quantifier, bindings, body, slots);
}
