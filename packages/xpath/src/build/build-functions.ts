import { XPathErrorCode, xpathError } from '@/api/xpath-exception';
import type { Expression } from '@/expressions/expression';
import { DynamicCall } from '@/expressions/functions/dynamic-call';
import { InlineFunction } from '@/expressions/functions/inline-function';
import { NamedFunctionReference } from '@/expressions/functions/named-function-reference';
import { PartialApplication } from '@/expressions/functions/partial-application';
import { MAX_ARITY, namedFunction } from '@/runtime/named-functions';
import { ANY_SEQUENCE, type FunctionSignature } from '@/static/matchers';
import { resolveFunctionName, resolvePlainName } from '@/static/name-resolution';
import { expandedKey } from '@/static/static-context';
import { compileSequenceType } from '@/static/type-resolution';
import type {
  ArgumentSyntax,
  DynamicArrowSyntax,
  DynamicCallSyntax,
  InlineFunctionSyntax,
  NamedFunctionReferenceSyntax,
  UnresolvedName,
} from '@/syntax/syntax-tree';
import { typeOfSequenceType } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';
import { unknownFunction } from './static-errors.ts';

/** The item of the function a name and arity give, as an expression; XPST0017 for none. */
export function buildFunctionItem(name: UnresolvedName, arity: number, context: BuildContext): Expression {
  const { staticContext } = context;
  const resolved = resolveFunctionName(name, staticContext);
  const make = namedFunction(resolved.namespaceURI, resolved.localName, arity, staticContext);
  // The item of a function that must be called each time is made each time too.
  if (staticContext.functions.find(resolved.namespaceURI, resolved.localName, arity)?.newEachTime === true)
    context.isEachTime = true;
  return make === undefined ? unknownFunction(name, arity, staticContext) : new NamedFunctionReference(make);
}

/** Builds `name#arity`; FOAR0002 for an arity no call can have. */
export function buildNamedFunctionReference(syntax: NamedFunctionReferenceSyntax, context: BuildContext): Expression {
  const { arity, name } = syntax;
  if (arity > MAX_ARITY)
    return xpathError(
      XPathErrorCode.ARITY_OVERFLOW,
      `A function cannot take ${arity} arguments`,
      syntax,
      context.staticContext.text
    );
  return buildFunctionItem(name, arity, context);
}

/** Raises XQST0039 when two parameters of an inline function have one name. */
function checkParameterNames(syntax: InlineFunctionSyntax, context: BuildContext): void {
  const seen = new Set<string>();
  for (const parameter of syntax.parameters) {
    const key = expandedKey(resolvePlainName(parameter.name, context.staticContext));
    if (seen.has(key))
      xpathError(
        XPathErrorCode.DUPLICATE_PARAMETER,
        `The parameter $${parameter.name.localName} is declared twice`,
        parameter,
        context.staticContext.text
      );
    seen.add(key);
  }
}

/** Builds `function($a as T) as R { body }`: the body with its parameters in scope and no focus. */
export function buildInlineFunction(syntax: InlineFunctionSyntax, context: BuildContext): Expression {
  checkParameterNames(syntax, context);
  const { staticContext } = context;
  const typeOf = (type: InlineFunctionSyntax['returnType']) =>
    type === undefined ? ANY_SEQUENCE : compileSequenceType(type, staticContext);
  const signature: FunctionSignature = {
    parameterTypes: syntax.parameters.map((parameter) => typeOf(parameter.type)),
    returnType: typeOf(syntax.returnType),
  };
  const slots = syntax.parameters.map((parameter, index) => {
    const key = expandedKey(resolvePlainName(parameter.name, staticContext));
    return context.bind(key, typeOfSequenceType(signature.parameterTypes[index] as FunctionSignature['returnType']));
  });
  // The body runs when the function is called, so making the function does not wait for what the body reads.
  const before = context.isAsync;
  const { region } = context;
  // Each call has its own copy of the variables, so nothing in the body is cached for a loop around the function.
  context.region = undefined;
  const body = context.withFocusType(undefined, () => build(syntax.body, context));
  context.region = region;
  context.isAsync = before;
  for (let count = slots.length; count > 0; count--) context.unbind();
  // A function made here is a new one each time.
  context.isEachTime = true;
  return new InlineFunction({ signature, slots, body, declaresResult: syntax.returnType !== undefined });
}

/**
 * A call of the function item an expression gives, with arguments: a partial application when an
 * argument is `?`. Any function item may read a resource, so the expression may wait.
 */
export function buildCallOf(
  target: Expression,
  argumentList: readonly ArgumentSyntax[],
  context: BuildContext
): Expression {
  const built = argumentList.map((argument) =>
    argument.kind === 'argument-placeholder' ? undefined : build(argument, context)
  );
  // A function item may be of any function, so what it gives may be new each time.
  context.isEachTime = true;
  if (built.includes(undefined)) return new PartialApplication(target, built);
  context.isAsync = true;
  return new DynamicCall(target, built as readonly Expression[]);
}

/** Builds `$f(a, b)`, and `a => $f(b)`, which calls `$f(a, b)`. */
export function buildDynamicCall(syntax: DynamicCallSyntax | DynamicArrowSyntax, context: BuildContext): Expression {
  const target = build(syntax.function, context);
  const argumentList = syntax.kind === 'dynamic-arrow' ? [syntax.operand, ...syntax.arguments] : syntax.arguments;
  return buildCallOf(target, argumentList, context);
}
