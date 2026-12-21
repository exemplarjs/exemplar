import { XPathErrorCode } from '@/api/xpath-exception';
import type { Expression } from '@/expressions/expression';
import { DynamicCall } from '@/expressions/functions/dynamic-call';
import { InlineFunction } from '@/expressions/functions/inline-function';
import { NamedFunctionReference } from '@/expressions/functions/named-function-reference';
import { PartialApplication } from '@/expressions/functions/partial-application';
import { MAX_ARITY, namedFunction } from '@/runtime/named-functions';
import { type FunctionSignature, SequenceTypes } from '@/static/matchers';
import { resolveFunctionName, resolvePlainName } from '@/static/name-resolution';
import { expandedKey, type StaticContext } from '@/static/static-context';
import { compileSequenceType, printName } from '@/static/type-resolution';
import type {
  ArgumentSyntax,
  DynamicCallSyntax,
  InlineFunctionSyntax,
  NamedFunctionReferenceSyntax,
  UnresolvedName,
} from '@/syntax/syntax-tree';
import { typeOfSequenceType } from '@/types/static-type';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** Raises XPST0017 for a name and arity that no function has. */
export function unknownFunction(name: UnresolvedName, arity: number, context: StaticContext): never {
  const resolved = resolveFunctionName(name, context);
  const explanation = context.functions.missingFunctionHint(resolved.namespaceURI, resolved.localName);
  const message = `There is no function ${printName(name)}#${arity}`;
  const detail = explanation === undefined ? message : `${message}: ${explanation}`;
  return context.fail(XPathErrorCode.UNKNOWN_FUNCTION, detail, name);
}

/** The item of the function a name and arity give, as an expression; XPST0017 for none. */
export function buildFunctionItem(name: UnresolvedName, arity: number, context: BuildContext): Expression {
  const { staticContext } = context;
  const resolved = resolveFunctionName(name, staticContext);
  const { evaluationContext, functions } = staticContext;
  const factory = namedFunction(resolved.namespaceURI, resolved.localName, arity, evaluationContext, functions);
  const definition = staticContext.functions.find(resolved.namespaceURI, resolved.localName, arity);
  // The item of a function that must be called each time is made each time too.
  if (definition?.preventsCaching === true) context.staticProperties.preventsCaching = true;
  return factory === undefined ? unknownFunction(name, arity, staticContext) : new NamedFunctionReference(factory);
}

/** Builds `name#arity`; FOAR0002 for an arity no call can have. */
export function buildNamedFunctionReference(syntax: NamedFunctionReferenceSyntax, context: BuildContext): Expression {
  const { arity, name } = syntax;
  if (arity > MAX_ARITY)
    return context.staticContext.fail(
      XPathErrorCode.ARITY_OVERFLOW,
      `A function cannot take ${arity} arguments`,
      syntax
    );
  return buildFunctionItem(name, arity, context);
}

/** The expanded keys of an inline function's parameters; XQST0039 when two have one name. */
function parameterKeys(syntax: InlineFunctionSyntax, context: BuildContext): string[] {
  const keys: string[] = [];
  for (const parameter of syntax.parameters) {
    const key = expandedKey(resolvePlainName(parameter.name, context.staticContext));
    if (keys.includes(key))
      context.staticContext.fail(
        XPathErrorCode.DUPLICATE_PARAMETER,
        `The parameter $${parameter.name.localName} is declared twice`,
        parameter
      );
    keys.push(key);
  }
  return keys;
}

/** Builds `function($a as T) as R { body }`: the body with its parameters in scope and no focus. */
export function buildInlineFunction(syntax: InlineFunctionSyntax, context: BuildContext): Expression {
  const keys = parameterKeys(syntax, context);
  const { staticContext } = context;
  const typeOf = (type: InlineFunctionSyntax['returnType']) =>
    type === undefined ? SequenceTypes.ANY_ITEMS : compileSequenceType(type, staticContext);
  const signature: FunctionSignature = {
    parameterTypes: syntax.parameters.map((parameter) => typeOf(parameter.type)),
    returnType: typeOf(syntax.returnType),
  };
  const slots = keys.map((key, index) => context.bind(key, typeOfSequenceType(signature.parameterTypes[index])));
  const { region, isInInlineFunction } = context;
  // Each call has its own copy of the variables, so nothing in the body is cached for a loop around the function.
  context.region = undefined;
  context.isInInlineFunction = true;
  const body = context.withFocusType(undefined, () => build(syntax.body, context));
  context.isInInlineFunction = isInInlineFunction;
  context.region = region;
  context.unbind(slots.length);
  // The body runs when the function is called, so making the function does not wait for what the body reads.
  context.staticProperties.isAsync = false;
  // A function made here is a new one each time.
  context.staticProperties.preventsCaching = true;
  const locateError = staticContext.functionErrorLocator();
  return new InlineFunction({ signature, slots, body, declaresResult: syntax.returnType !== undefined, locateError });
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
  context.staticProperties.preventsCaching = true;
  if (built.includes(undefined)) return new PartialApplication(target, built);
  // A map or an array is looked in, which never waits; any other function item may.
  if (target.type.isMapOrArray !== true) context.staticProperties.isAsync = true;
  return new DynamicCall(target, built as readonly Expression[]);
}

/** Builds `$f(a, b)`. */
export function buildDynamicCall(syntax: DynamicCallSyntax, context: BuildContext): Expression {
  return buildCallOf(build(syntax.function, context), syntax.arguments, context);
}
