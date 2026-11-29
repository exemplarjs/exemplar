import type { XdmNode, XdmValue } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import type { Expression } from '@/expressions/expression';
import type { Awaitable } from '@/runtime/awaitable';
import type { CallContext, DynamicContext, FocusReads } from '@/runtime/dynamic-context';
import type { PlainKind } from '@/runtime/plain-values';
import type { SequenceTypeMatcher } from '@/static/matchers';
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
export type FunctionDefinition = FocusFreeFunction | (FunctionDescription & FocusReadingImplementations);

/** A function that reads nothing of the focus, as most do. */
export type FocusFreeFunction = FunctionDescription & FocusFreeImplementations;

/** The implementations of a function that reads nothing of the focus. */
interface FocusFreeImplementations {
  readonly reads?: undefined;
  /**
   * What the function does at one place it is called from. Most functions give the same
   * implementation everywhere; one that keeps state, such as the patterns it has translated, makes
   * a new one for each place, so that the state belongs to that call and goes with its expression.
   */
  readonly implementationForCall: () => FunctionImplementation;
  /** What the function does as a function item, when that is not what a call of it by name does. */
  readonly implementationForItem?: () => FunctionImplementation;
}

/** The implementations of a function that reads the focus, and what it reads of it. */
interface FocusReadingImplementations {
  readonly reads: FocusReads;
  readonly implementationForCall: () => FocusImplementation;
  readonly implementationForItem?: () => FocusImplementation;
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
  /** Each parameter's kind; the last one's is that of every further argument where the last parameter repeats. */
  readonly parameters: readonly PlainKind[];
  readonly result: PlainKind;
  /** What it does at one place it is called from, as `implementationForCall` gives the general form. */
  readonly forCall: () => PlainImplementation;
  /** Whether it is of the context item, which a call with no argument gives it as its one argument. */
  readonly ofContext?: boolean;
  /**
   * Whether it holds for arguments of these static types, for a form narrower than the function, as
   * a sum of plain numbers holds only for integers; `byCodePoints` says whether strings compare by
   * code points. A form without it holds for any arguments.
   */
  readonly holdsFor?: (types: readonly StaticType[], byCodePoints: boolean) => boolean;
}

/** A function with a plain form of its own, narrower than the function, beside its general one. */
export function withPlainForm(definition: FunctionDefinition, plain: PlainForm): FunctionDefinition {
  return { ...definition, plain };
}

/** What a function of the context node gives as a string: of the node, and of its name alone when it reads nothing else. */
interface NodeToString {
  readonly call: (node: XdmNode) => string;
  readonly ofName?: (name: QName) => string;
}

/**
 * The body of a function that is an expression run in a context made from the arguments, as a
 * stylesheet function's is. A call asks the body for the form the call is asked for, so that a
 * test of `f:is-empty(.)` asks the body for its truth, with no value made between.
 */
export interface CallBody {
  /** The body, asked for at each call, as it may be compiled after the calls of it are. */
  readonly expression: () => Expression;
  /** The context the body runs in for a call's arguments, already converted to its parameter types. */
  readonly enter: (args: readonly XdmValue[], context: CallContext) => DynamicContext;
}

/** What a function is, apart from what it does. */
interface FunctionDescription {
  readonly namespaceURI: string;
  readonly localName: string;
  readonly parameterTypes: readonly SequenceTypeMatcher[];
  readonly returnType: SequenceTypeMatcher;
  /** Whether the last parameter repeats, as `fn:concat`'s does, for any number of arguments from the count of parameters. */
  readonly variadic: boolean;
  /** Whether every call must be made: it gives new nodes each time, or does something outside the expression, as `fn:trace` does. */
  readonly newEachTime?: boolean;
  /** Whether the first argument is the URI of a resource it reads, which asynchronous evaluation fetches first when it is a literal. */
  readonly readsResource?: boolean;
  /** Whether it may give a promise for a resource it reads by other means; a function that reads by URI or takes a function argument may. */
  readonly isAsync?: boolean;
  /** How much of its first argument it needs, when not all: so many first items, any one item, as `exists` needs, or only their count. */
  readonly lazyFirst?: number | 'any' | 'count';
  /** Whether its result is its one argument's effective boolean value, or the opposite when negated: a call reads no more than decides it. */
  readonly argumentTruth?: 'same' | 'negated';
  /** How it is called on plain values, when its parameters or its result have plain kinds. */
  readonly plain?: PlainForm;
  /** Its body, when it is an expression that gives its value at once. */
  readonly body?: CallBody;
  /** What it gives of the context node as a string, for a function of the context node such as `name()`. */
  readonly nodeToString?: NodeToString;
}

/**
 * How many patterns or pictures a function caches at one place it is called from. One written in
 * the expression needs a single entry; one computed for each item needs more.
 */
export const CALL_CACHE_CAPACITY = 16;

/** Whether a function may give a promise: it reads resources, or calls the function items it is given. */
export function isAsync(definition: FunctionDefinition): boolean {
  return (
    definition.isAsync === true ||
    definition.readsResource === true ||
    definition.parameterTypes.some((type) => type.itemType?.shape.kind === 'function')
  );
}

/** A function that reads a resource by the URI that is its first argument, which is fetched first when it is a literal. */
export function reading(definition: FunctionDefinition): FunctionDefinition {
  return { ...definition, readsResource: true };
}

/** A function that may give a promise for a resource it reads by other means. */
export function awaiting(definition: FunctionDefinition): FunctionDefinition {
  return { ...definition, isAsync: true };
}

/** A function every call of which must be made: it gives new nodes each time, or does something outside the expression. */
export function callingEachTime(definition: FunctionDefinition): FunctionDefinition {
  return { ...definition, newEachTime: true };
}

/** How many first items tell one item from several: a second shows there are more, as `exactly-one` and effective boolean values ask. */
export const ITEMS_THAT_TELL_SEVERAL = 2;

/** The functions of one name: those of a fixed arity by arity, and the variadic one, if any. */
interface NamedFunctions {
  readonly byArity: (FunctionDefinition | undefined)[];
  variadic: FunctionDefinition | undefined;
}

/**
 * The functions an expression can call, by name and number of arguments.
 *
 * @example
 * const library = new FunctionLibrary().add(...coreFunctions);
 * library.find(FN_NAMESPACE, 'count', 1); // fn:count#1
 */
export class FunctionLibrary {
  /** The functions by namespace, then by local name. */
  readonly #names = new Map<string, Map<string, NamedFunctions>>();
  /** Says where to find a function the library lacks, for the error that names it. */
  readonly explainMissing: (namespaceURI: string, localName: string) => string | undefined;

  /** The library this one adds to, searched for what this one lacks. */
  readonly #base: FunctionLibrary | undefined;

  constructor(
    explainMissing: (namespaceURI: string, localName: string) => string | undefined = () => undefined,
    base?: FunctionLibrary
  ) {
    this.explainMissing = explainMissing;
    this.#base = base;
  }

  /** Adds functions, a later one replacing an earlier one of the same name and arity. */
  add(...definitions: readonly FunctionDefinition[]): this {
    for (const definition of definitions) {
      const { namespaceURI, localName } = definition;
      let inNamespace = this.#names.get(namespaceURI);
      if (inNamespace === undefined) {
        inNamespace = new Map();
        this.#names.set(namespaceURI, inNamespace);
      }
      let named = inNamespace.get(localName);
      if (named === undefined) {
        named = { byArity: [], variadic: undefined };
        inNamespace.set(localName, named);
      }
      if (definition.variadic) named.variadic = definition;
      else named.byArity[definition.parameterTypes.length] = definition;
    }
    return this;
  }

  /** The function with a name and number of arguments, or undefined. */
  find(namespaceURI: string, localName: string, arity: number): FunctionDefinition | undefined {
    const named = this.#names.get(namespaceURI)?.get(localName);
    const exact = named?.byArity[arity];
    if (exact !== undefined) return exact;
    const variadic = named?.variadic;
    if (variadic !== undefined && arity >= variadic.parameterTypes.length) return variadic;
    return this.#base?.find(namespaceURI, localName, arity);
  }
}
