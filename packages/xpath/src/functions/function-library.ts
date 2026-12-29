import type { XdmNode, XdmValue } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import { computeIfAbsent } from '@exemplarjs/xml/internal';
import type { Expression } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { CallContext, DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import type { PlainKind } from '@/runtime/plain-values';
import type { SequenceTypeMatcher } from '@/static/matchers';
import type { EvaluationContext, StaticContext } from '@/static/static-context';
import type { StaticType } from '@/types/static-type';

/**
 * What a function does: its arguments, already converted to its parameter types, and the dynamic
 * context without its focus, to its result, or a promise of it for one that pauses.
 */
export type FunctionImplementation = (args: readonly XdmValue[], context: CallContext) => Awaitable<XdmValue>;

/** What a function that reads the focus does, as `fn:position` and `fn:name#0` do: a `FunctionImplementation` given the focus too. */
export type FocusImplementation = (args: readonly XdmValue[], context: DynamicContext) => Awaitable<XdmValue>;

/**
 * A function: its name, its parameter and result types, and what it does. One that reads the focus
 * says what it reads of it in `reads`, and only that one's implementations are given the focus.
 */
export type FunctionDefinition =
  | FocusFreeFunction
  | (FunctionDescriptor & Implementations<FocusImplementation> & { readonly reads: FocusReads });

/** A function that reads nothing of the focus, as most do. */
export type FocusFreeFunction = FunctionDescriptor &
  Implementations<FunctionImplementation> & { readonly reads?: undefined };

/** What a function does, by where it is used. */
interface Implementations<Implementation> {
  /**
   * What the function does at one place it is called from, given that place's static context and the host's value
   * for the expression it is in, which only the host's functions read. Most functions give the same implementation
   * everywhere; one that keeps state, such as the patterns it has translated, or reads the static context, such as
   * its base URI, makes one for each place.
   */
  readonly implementationForCall: (evaluationContext: EvaluationContext, host: unknown) => Implementation;
  /** What the function does as a function item, and so in the body of an inline function, when that is not what a call of it by name does. */
  readonly implementationForItem?: (evaluationContext: EvaluationContext) => Implementation;
}

/**
 * What a function does on plain values: the dynamic context, then its arguments, each as its
 * parameter's plain kind says, to its result as the result's kind says.
 */
export type PlainImplementation = (context: DynamicContext, ...args: never[]) => unknown;

/** What a plain implementation gives when its arguments are beyond plain values, such as integers too large: the call is then made in general. */
export const NOT_PLAIN = Symbol('not plain');

/**
 * How a function is called on plain values, with no XDM value made for an argument or the result.
 * A call asks each argument in the form its kind names, and answers the form its result's kind names.
 */
export interface PlainForm {
  /**
   * Each parameter's kind; the last one's is that of every further argument where the last parameter repeats. One more
   * than the function has parameters is that of the context item, which a call gives it as its last argument.
   */
  readonly parameters: readonly PlainKind[];
  readonly result: PlainKind;
  /** What it does at one place it is called from, as `implementationForCall` gives the general form. */
  readonly forCall: (evaluationContext: EvaluationContext) => PlainImplementation;
  /**
   * Whether it holds for arguments of these static types, for a form narrower than the function, as
   * a sum of plain numbers holds only for integers, given the static context of the place it is called
   * from, as `forCall` is. A form without it holds for any arguments.
   */
  readonly appliesTo?: (types: readonly StaticType[], staticContext: StaticContext) => boolean;
}

/** What a function of the context node gives as a string: of the node, and of its name alone when it reads nothing else. */
export interface NodeToString {
  readonly call: (node: XdmNode) => string;
  readonly ofName?: (name: QName) => string;
}

/**
 * The body of a function that is an expression run in a context made from the arguments, as a
 * stylesheet function's is. A call asks the body for the form the call is asked for, so that a
 * test of `f:is-empty(.)` asks the body for its truth, with no value made between. The body locates
 * its own errors, and waits where the function may.
 */
export interface CallBody {
  /** The body, asked for at each call, as it may be compiled after the calls of it are. */
  readonly expression: () => Expression;
  /** The context the body runs in for a call's arguments, already converted to its parameter types. */
  readonly enter: (args: readonly XdmValue[], context: CallContext) => DynamicContext;
}

/** What a function is, apart from what it does. */
interface FunctionDescriptor {
  readonly namespaceURI: string;
  readonly localName: string;
  readonly parameterTypes: readonly SequenceTypeMatcher[];
  readonly returnType: SequenceTypeMatcher;
  /** The fewest arguments it takes, when its last parameters are optional; else as many as its parameters. */
  readonly minArity?: number;
  /** Whether the last parameter repeats, as `fn:concat`'s does, for any number of arguments from the count of parameters. */
  readonly variadic: boolean;
  /** Whether every call must run, as one that gives new nodes or has a side effect must, such as `fn:trace`'s, so none is cached for a loop. */
  readonly preventsCaching?: boolean;
  /**
   * What its first argument is the URI of, which asynchronous evaluation fetches first when it is a literal: a document,
   * in which a fragment identifier names an element, or text, which refuses one.
   */
  readonly readsResource?: 'document' | 'text';
  /** Whether it may give a promise for a resource it reads by other means; a function that reads by URI or takes a function argument may. */
  readonly isAsync?: boolean;
  /** How much of its first argument it needs, when not all: so many first items, any one item, as `exists` needs, or only their count. */
  readonly lazyFirst?: number | 'any' | 'count';
  /** Whether its result is its one argument's effective boolean value, or the opposite when negated: a call reads no more than decides it. */
  readonly argumentTruth?: 'same' | 'negated';
  /** How it is called on plain values, when its parameters or its result have plain kinds. */
  readonly plain?: PlainForm;
  /** Its body, when it is an expression that a call may ask directly. */
  readonly body?: CallBody;
  /** What it gives of the context node as a string, for a function of the context node such as `name()`. */
  readonly nodeToString?: NodeToString;
}

/**
 * How many patterns or pictures a function caches at one place it is called from. One written in
 * the expression needs a single entry; one computed for each item needs more.
 */
export const CALL_CACHE_CAPACITY = 16;

/** Whether a function called with a number of arguments may give a promise: it reads resources, or calls the function items it is given. */
export function isAsync(definition: FunctionDefinition, arity: number): boolean {
  return (
    definition.isAsync === true ||
    definition.readsResource !== undefined ||
    definition.parameterTypes.slice(0, arity).some((type) => type.itemType.shape.kind === 'function')
  );
}

/** A function that may give a promise for a resource it reads by other means. */
export function asynchronous(definition: FunctionDefinition): FunctionDefinition {
  return { ...definition, isAsync: true };
}

/** How many first items tell one item from several: a second shows there are more, as `exactly-one` and effective boolean values ask. */
export const CARDINALITY_PROBE_SIZE = 2;

/** Whether a function can be called with a number of arguments. */
function acceptsArity(definition: FunctionDefinition, arity: number): boolean {
  const { parameterTypes, variadic, minArity = parameterTypes.length } = definition;
  return arity >= minArity && (variadic || arity <= parameterTypes.length);
}

/**
 * The functions an expression can call, by name and number of arguments.
 *
 * @example
 * const library = new FunctionLibrary().add(...coreFunctions);
 * library.find(FN_NAMESPACE, 'count', 1); // fn:count#1
 */
export class FunctionLibrary {
  /** The functions by namespace, then by local name, the last added first. */
  readonly #definitions = new Map<string, Map<string, FunctionDefinition[]>>();
  /** Says where to find a function the library lacks, for the error that names it. */
  readonly missingFunctionHint: (namespaceURI: string, localName: string) => string | undefined;

  /** The library this one adds to, searched for what this one lacks. */
  readonly #base: FunctionLibrary | undefined;

  constructor(
    missingFunctionHint: (namespaceURI: string, localName: string) => string | undefined = () => undefined,
    base?: FunctionLibrary
  ) {
    this.missingFunctionHint = missingFunctionHint;
    this.#base = base;
  }

  /** Adds functions, a later one replacing an earlier one of the same name and arity. */
  add(...definitions: readonly FunctionDefinition[]): this {
    for (const definition of definitions) {
      const { namespaceURI, localName } = definition;
      const inNamespace = computeIfAbsent(this.#definitions, namespaceURI, () => new Map());
      computeIfAbsent(inNamespace, localName, () => []).unshift(definition);
    }
    return this;
  }

  /** Whether the library has a function of a name, of any number of arguments. */
  hasName(namespaceURI: string, localName: string): boolean {
    return (
      this.#definitions.get(namespaceURI)?.has(localName) === true ||
      this.#base?.hasName(namespaceURI, localName) === true
    );
  }

  /** The function with a name and number of arguments, or undefined. */
  find(namespaceURI: string, localName: string, arity: number): FunctionDefinition | undefined {
    const named = this.#definitions.get(namespaceURI)?.get(localName);
    const found = named?.find((definition) => acceptsArity(definition, arity));
    return found ?? this.#base?.find(namespaceURI, localName, arity);
  }
}
