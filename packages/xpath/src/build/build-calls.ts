import { Occurrence, XS_NAMESPACE } from '@exemplarjs/xdm';
import type { Expression } from '@/expressions/expression';
import { AsyncFunctionCall } from '@/expressions/functions/async-function-call';
import { BodyCall } from '@/expressions/functions/body-call';
import { CountCall } from '@/expressions/functions/count-call';
import { FirstItemsCall } from '@/expressions/functions/first-items-call';
import { type ArgumentConverter, FunctionCall, type FunctionCallParts } from '@/expressions/functions/function-call';
import { NodeToStringCall } from '@/expressions/functions/node-to-string-call';
import { type PlainArgument, PlainCall } from '@/expressions/functions/plain-call';
import { TruthCall } from '@/expressions/functions/truth-call';
import { ContextItem } from '@/expressions/values/context-item';
import { codepointCollation } from '@/functions/collations/collation';
import { absoluteURI } from '@/functions/core/uri-resolution';
import { type FunctionDefinition, isAsync } from '@/functions/function-library';
import { parameterKind } from '@/functions/signatures';
import { constructorTarget } from '@/runtime/casts';
import { READS_NOTHING } from '@/runtime/dynamic-context';
import { definitionSignature } from '@/runtime/named-functions';
import { givesPlain, type PlainKind, plainKindOf, toPlain } from '@/runtime/plain-values';
import type { SequenceTypeMatcher } from '@/static/matchers';
import { resolveFunctionName } from '@/static/name-resolution';
import type { ArgumentSyntax, ExpressionSyntax, FunctionCallSyntax, StaticArrowSyntax } from '@/syntax/syntax-tree';
import { typeOfSequenceType } from '@/types/static-type';
import { argumentConverter, compatibleConverter } from './argument-conversion.ts';
import type { BuildContext } from './build-context.ts';
import { buildCallOf, buildFunctionItem } from './build-functions.ts';
import { buildConstructorCall } from './build-types.ts';
import { build } from './builder.ts';
import { unknownFunction } from './static-errors.ts';

/** A call of a function that reads only the first items of its one argument, their count, or its truth; undefined for any other. */
function buildLazyCall(definition: FunctionDefinition, operand: Expression): Expression | undefined {
  const { argumentTruth, lazyFirst } = definition;
  if (argumentTruth !== undefined) return new TruthCall(operand, argumentTruth);
  if (lazyFirst === undefined) return undefined;
  if (lazyFirst === 'count') return new CountCall(operand);
  const implementation = definition.implementationForCall();
  const limit = lazyFirst === 'any' ? 1 : lazyFirst;
  return new FirstItemsCall(implementation, operand, limit, typeOfSequenceType(definition.returnType));
}

/** What asks an argument for a plain value of a kind directly, for one whose static type is sure to give it. */
function askedPlainly(kind: PlainKind, argument: Expression): PlainArgument {
  switch (kind) {
    case 'string': {
      return (context) => argument.evaluateAsString(context);
    }
    case 'integer': {
      // An integer too large for a number is read from its value, as the general form reads it.
      return (context) => argument.evaluateAsInteger(context) ?? toPlain(kind, argument.evaluate(context));
    }
    case 'number': {
      return (context) => argument.evaluateAsNumber(context);
    }
    case 'strings': {
      return (context) => argument.evaluateAsStrings(context);
    }
    default: {
      return (context) => argument.evaluateAsIntegers(context);
    }
  }
}

/** What gives an argument as a plain value of a kind from its value, converted to the parameter's type first as any call converts it. */
function convertedToPlain(kind: PlainKind, argument: Expression, convert: ArgumentConverter): PlainArgument {
  if (convert === undefined) return (context) => toPlain(kind, argument.evaluate(context));
  return (context) => toPlain(kind, convert(argument.evaluate(context)));
}

/**
 * A call on plain values, for a function that has a plain form: each argument asked directly where
 * its static type is sure to give its parameter's kind, and converted first where it is not.
 * Undefined for a function without one, or whose form does not hold for these arguments.
 * `parts` are those of the call as it is compiled in general.
 */
function buildPlainCall(
  definition: FunctionDefinition,
  parts: FunctionCallParts,
  types: readonly SequenceTypeMatcher[],
  context: BuildContext
): Expression | undefined {
  const { plain, nodeToString } = definition;
  const [only] = parts.arguments;
  if (nodeToString !== undefined && (only === undefined || only instanceof ContextItem))
    return new NodeToStringCall(parts, nodeToString.call, nodeToString.ofName);
  if (plain === undefined) return undefined;
  // A function of the context item is given `.` as its argument.
  const argumentList = plain.ofContext === true ? [new ContextItem(context.focusType)] : parts.arguments;
  const { holdsFor } = plain;
  const byCodePoints = context.staticContext.defaultCollation === codepointCollation;
  const givenTypes = argumentList.map((argument) => argument.type);
  if (holdsFor !== undefined && !holdsFor(givenTypes, byCodePoints)) return undefined;
  const asked = argumentList.map((argument, index) => {
    const kind = parameterKind(plain, index);
    const declared = types[index];
    const isRequired = declared?.occurrence === Occurrence.EXACTLY_ONE;
    const declaredKind = declared === undefined ? 'value' : plainKindOf(declared);
    return holdsFor !== undefined || givesPlain(kind, declaredKind, isRequired, argument.type)
      ? askedPlainly(kind, argument)
      : convertedToPlain(kind, argument, parts.converters[index]);
  });
  return new PlainCall(new FunctionCall(parts), plain, asked);
}

/** A call of a function of the library with its arguments built, each converted as its static type needs. */
function buildLibraryCall(
  definition: FunctionDefinition,
  argumentList: readonly Expression[],
  context: BuildContext
): Expression {
  const mayWait = isAsync(definition);
  const lazy =
    argumentList.length === 1 && !mayWait ? buildLazyCall(definition, argumentList[0] as Expression) : undefined;
  if (lazy !== undefined) return lazy;
  const { localName } = definition;
  const types = definitionSignature(definition, argumentList.length).parameterTypes;
  const compatible = context.staticContext.xpath10Compatible;
  const converters = argumentList.map((argument, index) => {
    const type = types[index] as SequenceTypeMatcher;
    const describe = (): string => `Argument ${index + 1} of ${localName}()`;
    return compatible ? compatibleConverter(type, describe) : argumentConverter(argument.type, type, describe);
  });
  const parts: FunctionCallParts = {
    implementation: definition.implementationForCall(),
    arguments: argumentList,
    converters,
    type: typeOfSequenceType(definition.returnType),
    reads: definition.reads ?? READS_NOTHING,
  };
  if (mayWait) return new AsyncFunctionCall(parts);
  // A plain form takes its argument as the static type says it is, which the mode's conversion may change.
  if (compatible) return new FunctionCall(parts);
  if (definition.body !== undefined) return new BodyCall(parts, definition.body);
  return buildPlainCall(definition, parts, types, context) ?? new FunctionCall(parts);
}

/** Notes the resource a call reads when its first argument is a literal URI, for asynchronous evaluation to ask for first. */
function noteResourceURI(first: ArgumentSyntax | undefined, context: BuildContext): void {
  if (first?.kind !== 'literal' || typeof first.value.value !== 'string') return;
  const uri = absoluteURI(first.value.value, context.staticContext.baseURI);
  if (uri !== undefined) context.resourceURIs.push(uri);
}

/**
 * Builds `f(a, b)`, and `a => f(b)`, which calls `f(a, b)`: a call of a function of the library by
 * its name and arity, a cast for a constructor function, a partial application when an argument is
 * `?`; XPST0017 when there is no such function.
 */
export function buildFunctionCall(syntax: FunctionCallSyntax | StaticArrowSyntax, context: BuildContext): Expression {
  const { staticContext } = context;
  const { name } = syntax;
  const { namespaceURI, localName } = resolveFunctionName(name, staticContext);
  const argumentSyntax = syntax.kind === 'static-arrow' ? [syntax.operand, ...syntax.arguments] : syntax.arguments;
  const [first] = argumentSyntax;
  const arity = argumentSyntax.length;
  const target = namespaceURI === XS_NAMESPACE && arity === 1 ? constructorTarget(localName) : undefined;
  if (target !== undefined && first !== undefined && first.kind !== 'argument-placeholder')
    return buildConstructorCall(target, first, context);
  if (argumentSyntax.some((argument) => argument.kind === 'argument-placeholder'))
    return buildCallOf(buildFunctionItem(name, arity, context), argumentSyntax, context);
  const definition = staticContext.functions.find(namespaceURI, localName, arity);
  if (definition === undefined) {
    const deferred = staticContext.compileMissingCall?.(namespaceURI, localName, arity);
    return deferred ?? unknownFunction(name, arity, staticContext);
  }
  if (isAsync(definition)) context.isAsync = true;
  if (definition.newEachTime === true) context.isEachTime = true;
  if (definition.readsResource === true) noteResourceURI(first, context);
  const argumentList = argumentSyntax.map((argument) => build(argument as ExpressionSyntax, context));
  return buildLibraryCall(definition, argumentList, context);
}
