import type { XdmItem } from '@exemplarjs/xdm';
import { type EvaluationOptions, type XPathCompiler, XPathException, type XPathExecutable } from '@/index';
import { ASYNC, SYNCHRONOUS } from '@/runtime/awaitable';
import { fixtureOptions } from './fixtures.ts';

/** An executable with any variables, as the tests compile them. */
export type AnyExecutable = XPathExecutable<Record<string, unknown>>;

/** The ways of evaluating that have an asynchronous twin. */
type MethodName =
  | 'evaluate'
  | 'selectNodes'
  | 'evaluateString'
  | 'evaluateStrings'
  | 'evaluateNumber'
  | 'evaluateNumbers'
  | 'evaluateBoolean'
  | 'evaluateJS';

/** What a method gives, without the promise of its twin. */
type ResultOf<Method extends MethodName> = ReturnType<AnyExecutable[Method]>;

/** One evaluation's options beyond the fixtures': the variables, and settings replacing the fixtures' own. */
interface CallOptions extends EvaluationOptions {
  readonly variables?: Readonly<Record<string, unknown>>;
}

/**
 * The synchronous methods with resolvers that answer at once, or their asynchronous twins with
 * resolvers that answer with a promise: the same calls, the same results.
 */
export interface Methods {
  readonly name: string;
  /** Whether the resolvers answer with a promise. */
  readonly isAsync: boolean;
  /** Calls a method, or its twin, with the fixtures' clock and resources unless the options replace them; a raised error rejects. */
  call<Method extends MethodName>(
    method: Method,
    executable: AnyExecutable,
    contextItem: XdmItem | null,
    options?: CallOptions
  ): Promise<ResultOf<Method>>;
}

/** The options of a call: the fixtures', as the resolvers of a regime answer, replaced by those given. */
function optionsOf(isAsync: boolean, options: CallOptions): EvaluationOptions & { variables: Record<string, unknown> } {
  return { ...fixtureOptions(isAsync), ...options, variables: { ...options.variables } };
}

/** Both regimes of the methods. */
export const METHODS: readonly Methods[] = [
  {
    name: 'synchronous methods, resolvers answering at once',
    isAsync: false,
    call: (method, executable, contextItem, options = {}) =>
      Promise.resolve().then(
        () => executable[method](contextItem, optionsOf(SYNCHRONOUS, options)) as ResultOf<typeof method>
      ),
  },
  {
    name: 'asynchronous methods, resolvers answering with a promise',
    isAsync: true,
    call: (method, executable, contextItem, options = {}) =>
      executable[`${method}Async`](contextItem, optionsOf(ASYNC, options)) as Promise<ResultOf<typeof method>>,
  },
];

/** What an expression is compiled and evaluated with. */
interface Evaluation {
  readonly compiler: XPathCompiler;
  readonly contextItem: XdmItem | null;
  readonly variables: Readonly<Record<string, unknown>>;
}

/** What a method gives of an expression, or the code of the error it raises. */
export async function resultOrCode<Method extends MethodName>(
  methods: Methods,
  method: Method,
  { compiler, contextItem, variables }: Evaluation,
  expression: string
): Promise<ResultOf<Method> | string> {
  try {
    const executable = compiler.compile(expression, { variables: Object.keys(variables) });
    return await methods.call(method, executable, contextItem, { variables });
  } catch (error) {
    if (error instanceof XPathException) return error.code;
    throw error;
  }
}
