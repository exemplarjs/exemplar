import { Occurrence, XS, XS_NAMESPACE } from '@exemplarjs/xdm';
import { absoluteURI } from '@exemplarjs/xml/internal';
import type { Expression } from '@/expressions/expression';
import { AsyncFunctionCall } from '@/expressions/functions/async-function-call';
import { BodyCall } from '@/expressions/functions/body-call';
import { CountCall } from '@/expressions/functions/count-call';
import { FirstItemsCall } from '@/expressions/functions/first-items-call';
import { type ArgumentConverter, FunctionCall, type FunctionCallConfig } from '@/expressions/functions/function-call';
import { NodeToStringCall } from '@/expressions/functions/node-to-string-call';
import { type PlainArgument, PlainCall } from '@/expressions/functions/plain-call';
import { TruthCall } from '@/expressions/functions/truth-call';
import { ContextItem } from '@/expressions/values/context-item';
import { Literal } from '@/expressions/values/literal';
import { type FunctionDefinition, isAsync } from '@/functions/function-library';
import { parameterKind } from '@/functions/signatures';
import { constructorTarget } from '@/runtime/casts';
import { READS_NOTHING } from '@/runtime/dynamic-context';
import { definitionSignature } from '@/runtime/named-functions';
import { canReadPlain, type PlainKind, plainKindOf, toPlain } from '@/runtime/plain-values';
import { atomicTypeOf, type SequenceTypeMatcher } from '@/static/matchers';
import { resolveFunctionName } from '@/static/name-resolution';
import type { StaticContext } from '@/static/static-context';
import type { ArgumentSyntax, ExpressionSyntax, FunctionCallSyntax } from '@/syntax/syntax-tree';
import { typeOfSequenceType } from '@/types/static-type';
import { argumentConverter, compatibleConverter } from './argument-conversion.ts';
import type { BuildContext } from './build-context.ts';
import { buildCallOf, buildFunctionItem, unknownFunction } from './build-functions.ts';
import { buildConstructorCall } from './build-types.ts';
import { build } from './builder.ts';

/** A call of a function that reads only the first items of its one argument, their count, or its truth; undefined for any other. */
function buildLazyCall(
  definition: FunctionDefinition,
  operand: Expression,
  staticContext: StaticContext
): Expression | undefined {
  const { argumentTruth, lazyFirst } = definition;
  if (argumentTruth !== undefined) return new TruthCall(operand, argumentTruth);
  if (lazyFirst === undefined) return undefined;
  if (lazyFirst === 'count') return new CountCall(operand);
  const implementation = definition.implementationForCall(staticContext.evaluationContext, staticContext.host);
  const limit = lazyFirst === 'any' ? 1 : lazyFirst;
  return new FirstItemsCall(implementation, operand, limit, typeOfSequenceType(definition.returnType));
}

/** The plain kinds an argument can be asked for directly; a boolean and an XDM value never are. */
type DirectlyEvaluatedKind = Exclude<PlainKind, 'boolean' | 'value'>;

/** What asks an argument for a plain value of each kind directly, for one whose static type is sure to give it. */
const ARGUMENT_EVALUATORS: Readonly<Record<DirectlyEvaluatedKind, (argument: Expression) => PlainArgument>> = {
  string: (argument) => {
    if (!(argument instanceof Literal)) return (context) => argument.evaluateAsString(context);
    const text = argument.evaluateAsString();
    return () => text;
  },
  // An integer too large for a number is read from its value, as the general form reads it.
  integer: (argument) => (context) =>
    argument.evaluateAsInteger(context) ?? toPlain('integer', argument.evaluate(context)),
  number: (argument) => (context) => argument.evaluateAsNumber(context),
  strings: (argument) => (context) => argument.evaluateAsStrings(context),
  integers: (argument) => (context) => argument.evaluateAsIntegers(context),
};

/** What gives an argument as a plain value of a kind from its value, converted to the parameter's type first as any call converts it. */
function convertedPlainArgument(kind: PlainKind, argument: Expression, convert: ArgumentConverter): PlainArgument {
  if (convert === undefined) return (context) => toPlain(kind, argument.evaluate(context));
  return (context) => toPlain(kind, convert(argument.evaluate(context)));
}

/**
 * What reads an argument as a plain value by XPath 1.0 compatibility mode's rules. A string parameter takes the first
 * item's string, '' for none where one is required; an `xs:anyAtomicType?` parameter passed as a string takes the same
 * of an argument known to hold nodes or atomic values. Any other argument is converted as the mode does.
 */
function compatiblePlainArgument(
  kind: PlainKind,
  declared: SequenceTypeMatcher | undefined,
  argument: Expression,
  convert: ArgumentConverter
): PlainArgument {
  if (kind !== 'string' || declared === undefined) return convertedPlainArgument(kind, argument, convert);
  const isString = plainKindOf(declared) === 'string';
  // A required string is '' for an argument that may be empty; an optional one is left empty, as it already has the type.
  if (isString && declared.occurrence === Occurrence.EXACTLY_ONE && argument.type.cardinality !== 'one')
    return (context) => argument.evaluateAsString(context) ?? '';
  const acceptsOneAtomic =
    atomicTypeOf(declared.itemType) === XS.anyAtomicType && declared.occurrence === Occurrence.ZERO_OR_ONE;
  // An array's members are its atomized value, which its string would not give.
  if (isString || (acceptsOneAtomic && argument.type.items !== 'any')) return ARGUMENT_EVALUATORS.string(argument);
  return convertedPlainArgument(kind, argument, convert);
}

/**
 * A call on plain values, for a function that has a plain form: each argument asked directly where
 * its static type is sure to give its parameter's kind, and converted first where it is not.
 * Undefined for a function without one, or whose form does not hold for these arguments.
 * `cfg` is that of the call as it is compiled in general.
 */
function buildPlainCall(
  definition: FunctionDefinition,
  cfg: FunctionCallConfig,
  types: readonly SequenceTypeMatcher[],
  context: BuildContext
): Expression | undefined {
  const { plain, nodeToString } = definition;
  const [only] = cfg.arguments;
  if (nodeToString !== undefined && (only === undefined || only instanceof ContextItem))
    return new NodeToStringCall(cfg, nodeToString);
  if (plain === undefined) return undefined;
  // A function of the context item is given `.` as its last argument.
  const usesContextItem = plain.parameters.length > definition.parameterTypes.length;
  const argumentList = usesContextItem ? [...cfg.arguments, new ContextItem(context.focusType)] : cfg.arguments;
  const { appliesTo } = plain;
  const compatible = context.staticContext.xpath10Compatible;
  const argumentTypes = argumentList.map((argument) => argument.type);
  // A form that holds for some static types may not hold for what compatibility mode makes of the arguments.
  if (appliesTo !== undefined && (compatible || !appliesTo(argumentTypes, context.staticContext))) return undefined;
  const plainArguments = argumentList.map((argument, index) => {
    const kind = parameterKind(plain, index);
    const declared = types[index];
    if (compatible) return compatiblePlainArgument(kind, declared, argument, cfg.converters[index]);
    const isRequired = declared?.occurrence === Occurrence.EXACTLY_ONE;
    const declaredKind = declared === undefined ? 'value' : plainKindOf(declared);
    return appliesTo !== undefined || canReadPlain(kind, declaredKind, isRequired, argument.type)
      ? ARGUMENT_EVALUATORS[kind as DirectlyEvaluatedKind](argument)
      : convertedPlainArgument(kind, argument, cfg.converters[index]);
  });
  return new PlainCall(
    new FunctionCall(cfg),
    plain.forCall(context.staticContext.evaluationContext),
    plain.result,
    plainArguments
  );
}

/** A call of a function of the library with its arguments built, each converted as its static type needs. */
function buildLibraryCall(
  definition: FunctionDefinition,
  argumentList: readonly Expression[],
  context: BuildContext
): Expression {
  const isAsyncCall = isAsync(definition, argumentList.length);
  // The body of an inline function runs only as a function item, so a function there does what it does as one.
  const forItem = context.isInInlineFunction ? definition.implementationForItem : undefined;
  const lazy =
    argumentList.length === 1 && !isAsyncCall && forItem === undefined
      ? buildLazyCall(definition, argumentList[0] as Expression, context.staticContext)
      : undefined;
  if (lazy !== undefined) return lazy;
  const { localName } = definition;
  const types = definitionSignature(definition, argumentList.length).parameterTypes;
  const { staticContext } = context;
  const compatible = staticContext.xpath10Compatible;
  const converters = argumentList.map((argument, index) => {
    const type = types[index] as SequenceTypeMatcher;
    const describeRole = (): string => `Argument ${index + 1} of ${localName}()`;
    return compatible ? compatibleConverter(type, describeRole) : argumentConverter(argument.type, type, describeRole);
  });
  const cfg: FunctionCallConfig = {
    implementation:
      forItem === undefined
        ? definition.implementationForCall(staticContext.evaluationContext, staticContext.host)
        : forItem(staticContext.evaluationContext),
    arguments: argumentList,
    converters,
    type: typeOfSequenceType(definition.returnType),
    reads: definition.reads ?? READS_NOTHING,
  };
  // A function's body is called in general as an item, and in compatibility mode.
  if (definition.body !== undefined && forItem === undefined && !compatible) return new BodyCall(cfg, definition.body);
  if (isAsyncCall) return new AsyncFunctionCall(cfg);
  // An item's form has no other.
  if (forItem !== undefined) return new FunctionCall(cfg);
  return buildPlainCall(definition, cfg, types, context) ?? new FunctionCall(cfg);
}

/** Notes the resource a call reads when its first argument is a literal URI, for asynchronous evaluation to ask for first. */
function collectResourceURI(
  first: ArgumentSyntax | undefined,
  resource: 'document' | 'text',
  context: BuildContext
): void {
  if (first?.kind !== 'literal' || typeof first.value.value !== 'string') return;
  const uri = absoluteURI(first.value.value, context.staticContext.evaluationContext.baseURI);
  // A text resource with a fragment identifier is refused before it is read.
  if (uri !== undefined && (resource === 'document' || !uri.includes('#'))) context.resourceURIs.push(uri);
}

/**
 * Builds `f(a, b)`: a call of a function of the library by
 * its name and arity, a cast for a constructor function, a partial application when an argument is
 * `?`; XPST0017 when there is no such function.
 */
export function buildFunctionCall(syntax: FunctionCallSyntax, context: BuildContext): Expression {
  const { staticContext } = context;
  const { name, arguments: argumentSyntax } = syntax;
  const { namespaceURI, localName } = resolveFunctionName(name, staticContext);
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
  if (isAsync(definition, arity)) context.staticProperties.isAsync = true;
  if (definition.preventsCaching === true) context.staticProperties.preventsCaching = true;
  if (definition.readsResource !== undefined) collectResourceURI(first, definition.readsResource, context);
  const argumentList = argumentSyntax.map((argument) => build(argument as ExpressionSyntax, context));
  return buildLibraryCall(definition, argumentList, context);
}
