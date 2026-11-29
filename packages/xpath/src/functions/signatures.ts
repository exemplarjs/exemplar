import type { XdmValue } from '@exemplarjs/xdm';
import type { Awaitable } from '@/runtime/awaitable';
import type { CallContext, DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import { READS_ITEM } from '@/runtime/dynamic-context';
import { fromPlain, type PlainKind, plainKindOf, toPlain } from '@/runtime/plain-values';
import { ANY_SEQUENCE, NONE, type SequenceTypeMatcher } from '@/static/matchers';
import { resolveFunctionName } from '@/static/name-resolution';
import { DEFAULT_NAMESPACES, type NamespaceContext } from '@/static/static-context';
import { compileSequenceType, sequenceTypeFromText } from '@/static/type-resolution';
import { parseSequenceType } from '@/syntax/parse-types';
import { TokenStream } from '@/syntax/token-stream';
import type {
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

/** The namespaces signatures are written with. */
function signatureContext(text: string): NamespaceContext {
  return { text, defaultElementNamespace: '', resolvePrefix: signaturePrefix };
}

/** Reads a signature's parameters, each `$name as type`, and whether `...` follows the last to make it repeat. */
function readParameters(
  tokens: TokenStream,
  context: NamespaceContext
): { types: SequenceTypeMatcher[]; variadic: boolean } {
  const types: SequenceTypeMatcher[] = [];
  tokens.expectSymbol('(');
  let variadic = false;
  while (!tokens.atSymbol(')')) {
    if (tokens.takeSymbol('..')) {
      tokens.expectSymbol('.');
      variadic = true;
      break;
    }
    tokens.expectSymbol('$');
    tokens.expectName();
    tokens.expectKeyword('as');
    types.push(compileSequenceType(parseSequenceType(tokens), context));
    tokens.takeSymbol(',');
  }
  tokens.expectSymbol(')');
  return { types, variadic };
}

/**
 * A sequence type written as signatures write it, such as `map(*)`, for the types of functions and
 * options made in code. It is compiled each time, so code that needs one often keeps it as a constant.
 */
export function sequenceTypeOf(text: string): SequenceTypeMatcher {
  return sequenceTypeFromText(text, signaturePrefix);
}

/** A signature with one more parameter after the others, such as `$collation as xs:string`. */
export function withLastParameter(signature: string, parameter: string): string {
  const close = signature.lastIndexOf(') as ');
  return `${signature.slice(0, close)}, ${parameter}${signature.slice(close)}`;
}

/** A signature's result type: a sequence type, or `none` for a function that never returns. */
function readReturnType(tokens: TokenStream, context: NamespaceContext): SequenceTypeMatcher {
  return tokens.takeKeyword('none') ? NONE : compileSequenceType(parseSequenceType(tokens), context);
}

/**
 * A function from its signature, written as F&O writes it, and what it does. An unprefixed name
 * is in the `fn` namespace; `...` after the last parameter makes it repeat; the result type
 * follows `as`, `item()*` when it is not given.
 *
 * @example
 * defineFunction('fn:abs($arg as xs:numeric?) as xs:numeric?', ([arg]) => ...);
 */
export function defineFunction(
  signature: string | Signature,
  implementation: FunctionImplementation
): FunctionDefinition {
  return defineStatefulFunction(signature, () => implementation);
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
  signature: string | Signature,
  implementation: FocusImplementation
): FunctionDefinition {
  return defineStatefulFocusFunction(reads, signature, () => implementation);
}

/** `defineFocusFunction` for a function that keeps state at each place it is called from, as `defineStatefulFunction` does. */
export function defineStatefulFocusFunction(
  reads: FocusReads,
  signature: string | Signature,
  makeImplementation: () => FocusImplementation
): FunctionDefinition {
  const read = typeof signature === 'string' ? readSignature(signature) : signature;
  return { ...read, reads, implementationForCall: makeImplementation };
}

/** A function's signature as read: its name, the types of its parameters and result, and whether its last parameter repeats. */
export type Signature = Pick<
  FunctionDefinition,
  'namespaceURI' | 'localName' | 'parameterTypes' | 'returnType' | 'variadic'
>;

/** Reads a signature written as F&O writes it, as `defineFunction` takes it, for a caller that defines a function from it often. */
export function readSignature(signature: string): Signature {
  const tokens = new TokenStream(signature);
  const context = signatureContext(signature);
  const name = resolveFunctionName(tokens.expectName(), context);
  const { types, variadic } = readParameters(tokens, context);
  const returnType = tokens.takeKeyword('as') ? readReturnType(tokens, context) : ANY_SEQUENCE;
  return { namespaceURI: name.namespaceURI, localName: name.localName, parameterTypes: types, returnType, variadic };
}

/**
 * A function that keeps state at each place it is called from, such as a cache of the pictures it
 * has parsed: `makeImplementation` is called once for each place, and its closure holds the state.
 */
export function defineStatefulFunction(
  signature: string | Signature,
  makeImplementation: () => FunctionImplementation
): FunctionDefinition {
  const read = typeof signature === 'string' ? readSignature(signature) : signature;
  return { ...read, implementationForCall: makeImplementation };
}

/**
 * A function that needs only so many first items of its first argument, any one of its items, or
 * only their count: a call reads no more of it, so `exists(//x)` stops at the first `x` it reaches.
 *
 * @example
 * defineLazyFunction('any', 'fn:exists($arg as item()*) as xs:boolean', ([arg = []]) => ...);
 */
export function defineLazyFunction(
  lazyFirst: number | 'any' | 'count',
  signature: string,
  implementation: FunctionImplementation
): FunctionDefinition {
  return { ...defineFunction(signature, implementation), lazyFirst };
}

/** What a function defined with and without a last parameter does: its other arguments, the last one or undefined, and the dynamic context to its result. */
export type LastImplementation = (
  args: readonly XdmValue[],
  last: XdmValue | undefined,
  context: CallContext
) => Awaitable<XdmValue>;

/** A function defined twice: by its signature, and with one more parameter after the others, its argument given or undefined. */
export function defineWithLast(
  signature: string,
  parameter: string,
  implementation: LastImplementation
): FunctionDefinition[] {
  return defineStatefulWithLast(signature, parameter, () => implementation);
}

/** `defineWithLast` for a function that keeps state at each place it is called from, as `defineStatefulFunction` does. */
export function defineStatefulWithLast(
  signature: string,
  parameter: string,
  makeImplementation: () => LastImplementation
): FunctionDefinition[] {
  return [
    defineStatefulFunction(signature, () => {
      const implementation = makeImplementation();
      return (args, context) => implementation(args, undefined, context);
    }),
    defineStatefulFunction(withLastParameter(signature, parameter), () => {
      const implementation = makeImplementation();
      return (args, context) => implementation(args.slice(0, -1), args.at(-1), context);
    }),
  ];
}

/** A parameter's kind in a plain form: the last one's for an argument beyond the parameters. */
export function parameterKind({ parameters }: PlainForm, index: number): PlainKind {
  return parameters[Math.min(index, parameters.length - 1)] as PlainKind;
}

/** The general form of a function written on plain values: its arguments unwrapped, its result wrapped. */
function generalForm(plain: PlainForm): () => FocusImplementation {
  return () => {
    const call = plain.forCall() as (context: DynamicContext, ...args: unknown[]) => unknown;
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
): FunctionDefinition {
  return defineStatefulPlainFunction(signature, () => implementation, kinds);
}

/** `definePlainFunction` for a function that keeps state at each place it is called from, as `defineStatefulFunction` does. */
export function defineStatefulPlainFunction(
  signature: string,
  makeImplementation: () => PlainImplementation,
  kinds?: readonly PlainKind[]
): FunctionDefinition {
  const read = readSignature(signature);
  const plain: PlainForm = {
    parameters: read.parameterTypes.map((type, index) => kinds?.[index] ?? plainKindOf(type)),
    result: plainKindOf(read.returnType),
    forCall: makeImplementation,
  };
  return { ...read, plain, implementationForCall: generalForm(plain) as () => FunctionImplementation };
}

/**
 * A plain function of one argument, and the same function of the context item with no argument,
 * as `normalize-space($arg)` and `normalize-space()` are.
 */
export function definePlainWithContextForm(
  signature: string,
  implementation: PlainImplementation,
  kinds?: readonly PlainKind[]
): FunctionDefinition[] {
  const ofArgument = definePlainFunction(signature, implementation, kinds);
  const plain = { ...(ofArgument.plain as PlainForm), ofContext: true };
  const general = ofArgument.implementationForCall() as FunctionImplementation;
  const ofContext: FunctionDefinition = {
    ...ofArgument,
    parameterTypes: [],
    plain,
    reads: READS_ITEM,
    implementationForCall: () => (_, context) => general([[context.contextItem()]], context),
  };
  return [ofContext, ofArgument];
}

/** `defineWithLast` for a plain function, which is given undefined for the last argument where there is none. */
export function definePlainWithLast(
  signature: string,
  parameter: string,
  implementation: PlainImplementation,
  kinds?: readonly PlainKind[]
): FunctionDefinition[] {
  return [
    definePlainFunction(signature, implementation, kinds),
    definePlainFunction(withLastParameter(signature, parameter), implementation, kinds),
  ];
}
