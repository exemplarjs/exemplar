import type { DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import { fromPlain, type PlainKind, plainKindOf, toPlain } from '@/runtime/plain-values';
import { type SequenceTypeMatcher, SequenceTypes } from '@/static/matchers';
import { resolveFunctionName } from '@/static/name-resolution';
import { DEFAULT_NAMESPACES, type NamespaceContext, type EvaluationContext } from '@/static/static-context';
import { compileSequenceType, sequenceTypeFromText } from '@/static/type-resolution';
import { parseSequenceType } from '@/syntax/parse-types';
import { TokenStream } from '@/syntax/token-stream';
import type {
  FocusFreeFunction,
  FocusImplementation,
  FunctionDefinition,
  FunctionImplementation,
  PlainForm,
  PlainImplementation,
} from './function-library.ts';

/** The namespace a prefix in a signature is bound to: one of the default namespaces. */
function signaturePrefix(prefix: string): string | undefined {
  return DEFAULT_NAMESPACES[prefix];
}

/** Reads a signature's parameters, each `$name as type` or, for an optional one, `$name? as type`; `...` after the last makes it repeat. */
function readParameters(
  tokens: TokenStream,
  context: NamespaceContext
): Pick<Signature, 'parameterTypes' | 'minArity' | 'variadic'> {
  const parameterTypes: SequenceTypeMatcher[] = [];
  let minArity = 0;
  tokens.expectSymbol('(');
  while (tokens.takeSymbol('$')) {
    tokens.expectName();
    if (!tokens.takeSymbol('?')) minArity++;
    tokens.expectKeyword('as');
    parameterTypes.push(compileSequenceType(parseSequenceType(tokens), context));
    tokens.takeSymbol(',');
  }
  const variadic = tokens.takeSymbol('..');
  if (variadic) tokens.expectSymbol('.');
  tokens.expectSymbol(')');
  return { parameterTypes, minArity, variadic };
}

/**
 * A sequence type written as signatures write it, such as `map(*)`, for the types of functions and
 * options made in code. It is compiled each time, so code that needs one often keeps it as a constant.
 */
export function sequenceTypeOf(text: string): SequenceTypeMatcher {
  return sequenceTypeFromText(text, signaturePrefix);
}

/** A signature's result type: a sequence type, or `none` for a function that never returns. */
function readReturnType(tokens: TokenStream, context: NamespaceContext): SequenceTypeMatcher {
  return tokens.takeKeyword('none') ? SequenceTypes.NONE : compileSequenceType(parseSequenceType(tokens), context);
}

/**
 * A function from its signature, written as F&O writes it, and what it does. An unprefixed name
 * is in the `fn` namespace; `?` after the names of the last parameters makes them optional, their
 * arguments undefined when not given; `...` after the last parameter makes it repeat; the result
 * type follows `as`, `item()*` when it is not given.
 *
 * @example
 * defineFunction('fn:abs($arg as xs:numeric?) as xs:numeric?', ([arg]) => ...);
 * defineFunction('fn:trace($value as item()*, $label? as xs:string) as item()*', ([value, label]) => ...);
 */
export function defineFunction(signature: string, implementation: FunctionImplementation): FocusFreeFunction {
  return definePreparedFunction(signature, () => implementation);
}

/**
 * A function that reads the focus, and what it reads of it: only a function defined so is given
 * the focus, so a call of any other is known to read none.
 *
 * @example
 * defineFocusFunction(READS_POSITION, 'fn:position() as xs:integer', (_, context) => ...);
 */
export function defineFocusFunction(
  reads: FocusReads,
  signature: string,
  implementation: FocusImplementation
): FunctionDefinition {
  return definePreparedFocusFunction(reads, signature, () => implementation);
}

/** `defineFocusFunction` for a function made for each place it is called from, as `definePreparedFunction` makes one. */
export function definePreparedFocusFunction(
  reads: FocusReads,
  signature: string,
  makeImplementation: (evaluationContext: EvaluationContext) => FocusImplementation
): FunctionDefinition {
  return { ...readSignature(signature), reads, implementationForCall: makeImplementation };
}

/** A function's signature as read: its name, the types of its parameters and result, and how many arguments it takes. */
type Signature = Pick<
  FunctionDefinition,
  'namespaceURI' | 'localName' | 'parameterTypes' | 'returnType' | 'minArity' | 'variadic'
>;

/** Reads a signature written as F&O writes it, as `defineFunction` takes it. */
function readSignature(signature: string): Signature {
  const tokens = new TokenStream(signature);
  // The namespaces signatures are written with.
  const context: NamespaceContext = { text: signature, defaultElementNamespace: '', resolvePrefix: signaturePrefix };
  const { namespaceURI, localName } = resolveFunctionName(tokens.expectName(), context);
  const parameters = readParameters(tokens, context);
  const returnType = tokens.takeKeyword('as') ? readReturnType(tokens, context) : SequenceTypes.ANY_ITEMS;
  return { namespaceURI, localName, ...parameters, returnType };
}

/**
 * A function set up once for each place it is called from, when that call is compiled, and given
 * that place's static context: its closure holds what the setup reads there, such as the base URI,
 * or keeps there, such as a cache of the pictures it has parsed.
 */
export function definePreparedFunction(
  signature: string,
  makeImplementation: (evaluationContext: EvaluationContext) => FunctionImplementation
): FocusFreeFunction {
  return { ...readSignature(signature), implementationForCall: makeImplementation };
}

/**
 * A function that needs only so many first items of its first argument, any one of its items, or
 * only their count: a call reads no more of it, so `exists(//x)` stops at the first `x` it reaches.
 *
 * @example
 * defineLazyFunction('any', 'fn:exists($arg as item()*) as xs:boolean', ([arg = EMPTY_SEQUENCE]) => ...);
 */
export function defineLazyFunction(
  lazyFirst: number | 'any' | 'count',
  signature: string,
  implementation: FunctionImplementation
): FunctionDefinition {
  return { ...defineFunction(signature, implementation), lazyFirst };
}

/** A parameter's kind in a plain form: the last one's for an argument beyond the parameters. */
export function parameterKind({ parameters }: PlainForm, index: number): PlainKind {
  return parameters[Math.min(index, parameters.length - 1)] as PlainKind;
}

/** The general form of a function written on plain values: its arguments unwrapped, its result wrapped. */
function generalForm(plain: PlainForm): (evaluationContext: EvaluationContext) => FocusImplementation {
  return (evaluationContext) => {
    const call = plain.forCall(evaluationContext) as (context: DynamicContext, ...args: unknown[]) => unknown;
    return (args, context) =>
      fromPlain(
        plain.result,
        call(context, ...args.map((value, index) => toPlain(parameterKind(plain, index), value)))
      );
  };
}

/**
 * A function written once, on plain values. It is given the dynamic context, then its arguments,
 * and its signature says what each is and what it gives: `xs:string?` a string or undefined,
 * `xs:boolean` a boolean, `xs:integer` a number, `xs:string*` strings, and any other type an XDM
 * value. `kinds` names the kinds where a parameter's type is wider than what the function reads of
 * it, as `fn:string`'s `item()?` is read as a string.
 *
 * @example
 * definePlainFunction('fn:upper-case($arg as xs:string?) as xs:string', (_, text = '') => text.toUpperCase());
 */
export function definePlainFunction(
  signature: string,
  implementation: PlainImplementation,
  kinds?: readonly PlainKind[]
): FocusFreeFunction {
  return definePreparedPlainFunction(signature, () => implementation, kinds);
}

/** `definePlainFunction` for a function made for each place it is called from, as `definePreparedFunction` makes one. */
export function definePreparedPlainFunction(
  signature: string,
  makeImplementation: (evaluationContext: EvaluationContext) => PlainImplementation,
  kinds?: readonly PlainKind[]
): FocusFreeFunction {
  const read = readSignature(signature);
  const plain: PlainForm = {
    parameters: read.parameterTypes.map((type, index) => kinds?.[index] ?? plainKindOf(type)),
    result: plainKindOf(read.returnType),
    forCall: makeImplementation,
  };
  return {
    ...read,
    plain,
    implementationForCall: generalForm(plain) as (evaluationContext: EvaluationContext) => FunctionImplementation,
  };
}

/**
 * A function, and its overload without the last parameter, which takes the context item in its place, as
 * `normalize-space($arg)` and `normalize-space()` do. `reads` is what that overload reads of the item, and
 * `makeImplementation` makes it for each place it is called from.
 */
export function withContextOverload(
  definition: FocusFreeFunction,
  reads: FocusReads,
  makeImplementation: FunctionDefinition['implementationForCall']
): FunctionDefinition[] {
  const contextOverload: FunctionDefinition = {
    ...definition,
    parameterTypes: definition.parameterTypes.slice(0, -1),
    minArity: definition.parameterTypes.length - 1,
    reads,
    implementationForCall: makeImplementation,
  };
  return [contextOverload, definition];
}
