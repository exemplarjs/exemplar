import { NameTable, type Tree, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import { ArraySequence, AttributePool, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { Converters, TemporalOptions } from '@exemplarjs/xpath';
import {
  attempt,
  type CallContext,
  type Awaitable,
  readTemporalOptions,
  ResourcePool,
} from '@exemplarjs/xpath/internal';
import type { TransformListener } from '@/api/transform-listener';
import {
  callListener,
  createRecoveryWarning,
  createXsltException,
  dynamicError,
  displayName,
  errorAtLocation,
  failMissingParameter,
  isRecoverableError,
  parameterFromJS,
  parameterRole,
  PLAIN_WARNING,
  RECOVERED_ERROR,
  type Recovery,
  warningKey,
  type XsltException,
} from '@/errors';
import { computeIfAbsent, createFrame, evaluateIn, FINISHED, forEachIndex } from '@/runtime/core';
import { type SpaceRule, type StrippedDocument, stripSelection } from '@/runtime/documents/strip-space';
import { type Output, type UnescapedRanges } from '@/runtime/output/output';
import type { FinalResult } from '@/runtime/output/output-format';
import { PrincipalResult } from '@/runtime/output/principal-result';
import type { Mode } from '@/runtime/templates/modes';
import { NO_ARGUMENTS } from '@/runtime/templates/rules';
import { TEMPORARY_OUTPUT, TemplateCall } from '@/runtime/templates/template-call';
import { type GlobalVariable } from '@/runtime/transform/global-variables';

/** What a transform is given to run with. */
export interface TransformSettings {
  /** The URI the principal result is written to, which the URIs of secondary results are relative to. */
  readonly baseOutputURI: string | undefined;
  /** What `xsl:strip-space` and `xsl:preserve-space` say of whitespace text in the documents the run reads. */
  readonly spaceRules: readonly SpaceRule[];
  /** Whether the run notes when output is temporary, which only `xsl:result-document` and `disable-output-escaping` need. */
  readonly tracksOutputState: boolean;
  readonly globals: readonly GlobalVariable[];
  /** The values of stylesheet parameters, by expanded key. */
  readonly parameters: ReadonlyMap<string, unknown>;
  /** How values cross between JavaScript and the stylesheet, as its compiler was given them. */
  readonly converters: Converters;
  /** The item global variables are evaluated with, as it was given: the run reads it in its tree's stripped copy. */
  readonly globalContextItem: XdmItem | undefined;
  readonly mode: Mode;
  /** The unnamed mode, which is current while a global variable is evaluated. */
  readonly unnamedMode: Mode;
  readonly resources: ResourcePool;
  /** The implementations of external functions, by expanded key. */
  readonly externalFunctions: ReadonlyMap<string, (...args: unknown[]) => unknown>;
  /** Whether the run waits for promises; a run that does not raises a TypeError for one. */
  readonly isAsync: boolean;
  /** How long a run that waits works, in milliseconds, before it lets the event loop run; 0 for a run that never does. */
  readonly yieldInterval: number;
  /** Hears the run's messages, traces and warnings. */
  readonly listener: TransformListener;
  /** The current date and time and the implicit timezone, where the caller gives them in place of the clock's and the machine's. */
  readonly temporal: TemporalOptions | undefined;
}

/** How many items the loops of a run that yields process between readings of the clock. */
const TICKS_PER_CLOCK_READ = 64;

/** The ticks of a run that never yields: a small integer, so that counting them down stays cheap, started again when they run out. */
const TICKS_WITHOUT_YIELDING = 0x3f_ff_ff_ff;

/**
 * A promise that resolves once the tasks waiting in the event loop have run: by setImmediate, else by a message, which
 * unlike `scheduler.yield()` runs after them and unlike a timer is not held back by the browser.
 */
function yieldToEventLoop(): Promise<void> {
  return new Promise((resolve) => {
    // eslint-disable-next-line no-restricted-globals -- feature-detected; browsers have no setImmediate
    if (typeof setImmediate === 'function') return void setImmediate(resolve);
    // A channel for each yield, as an open port would keep a process running.
    const { port1, port2 } = new MessageChannel();
    port1.addEventListener(
      'message',
      () => {
        port1.close();
        resolve();
      },
      { once: true }
    );
    port1.start();
    port2.postMessage(undefined);
  });
}

/** What a step that has finished, or failed and is left to be raised where it matters, gives. */
const finished = (): Awaitable<void> => FINISHED;

/** What is held for a value while it is worked out, as a global variable's or one `computeOncePerTree` gives, which finds one that depends on itself. */
const EVALUATING: XdmValue = new ArraySequence(Object.freeze([]));

/** Makes a cache by tree for a run. */
const createTreeCache = (): WeakMap<Tree, unknown> => new WeakMap();

/**
 * One run of a stylesheet: what the run keeps for its length beyond any one template call, such as
 * the values of global variables, the names of the trees it builds, key indexes and the secondary
 * results. What belongs to a call, such as the current mode and template rule, is in its
 * `TemplateCall`; what belongs to a place in the stylesheet, such as the current group, is in a
 * slot of the frame.
 */
export class Transform {
  readonly resources: ResourcePool;
  /** The names of every tree the run builds. */
  readonly names = new NameTable();
  readonly settings: TransformSettings;
  /** The item global variables are evaluated with, in its tree's stripped copy. */
  readonly globalContextItem: XdmItem | undefined;
  /** Where attributes constructed on their own are kept. */
  readonly attributePool = new AttributePool(this.names);
  /** The text written with escaping disabled in the trees the run keeps it for, which serializing them writes unescaped. */
  readonly unescapedRanges: UnescapedRanges = new WeakMap();
  /**
   * The call global variables, stylesheet functions, patterns, keys and accumulators run in: the
   * unnamed mode, no template rule, no tunnel parameters, and temporary output.
   */
  readonly functionCall: TemplateCall;
  /** The item a pattern is being matched against, which `current()` gives inside it; patterns never wait, so it is set only while one matches. */
  matchedItem: XdmItem | undefined;
  /** The secondary results `xsl:result-document` has made, by URI. */
  readonly resultDocuments = new Map<string, FinalResult>();
  /** The principal result, which `xsl:result-document` may write once; its destination gives the one it keeps. */
  principalResult = new PrincipalResult();
  /** The errors no `xsl:try` catches: those raised while a global variable was evaluated. */
  readonly uncatchableErrors = new WeakSet<object>();
  /** How many more items the loops process before the clock is read; never zero for a run that does not yield. */
  #ticks: number;
  #nextYield: number;
  readonly #startedAt = Date.now();
  #currentDateTime: Date | undefined;
  #implicitTimezone: number | undefined;
  readonly #globalValues: (XdmValue | undefined)[];
  /** The keys of the warnings already reported, as `warningKey` makes them. */
  readonly #reportedWarnings = new Set<string>();
  /** What parts of the run keep for its length, such as key indexes, each by the object that owns it. */
  readonly #runState = new Map<object, unknown>();

  constructor(settings: TransformSettings) {
    this.settings = settings;
    this.resources = settings.resources;
    this.functionCall = new TemplateCall(this, settings.unnamedMode, NO_ARGUMENTS, TEMPORARY_OUTPUT, undefined);
    this.#ticks = settings.yieldInterval > 0 ? TICKS_PER_CLOCK_READ : TICKS_WITHOUT_YIELDING;
    this.#nextYield = performance.now() + settings.yieldInterval;
    this.#globalValues = Array.from<XdmValue | undefined>({ length: settings.globals.length });
    this.globalContextItem = this.strippedItem(settings.globalContextItem);
    const { currentDateTime, implicitTimezone } = readTemporalOptions(settings.temporal);
    this.#currentDateTime = currentDateTime;
    this.#implicitTimezone = implicitTimezone;
  }

  get currentDateTime(): Date {
    this.#currentDateTime ??= new Date(this.#startedAt);
    return this.#currentDateTime;
  }

  get implicitTimezone(): number {
    // getTimezoneOffset counts minutes west of UTC; UTC itself is 0, not -0.
    this.#implicitTimezone ??= -new Date(this.#startedAt).getTimezoneOffset() || 0;
    return this.#implicitTimezone;
  }

  /**
   * Counts a tick of a loop, reading the clock once the ticks run out: a promise that resolves once the event loop has
   * run when the yield interval has passed, otherwise undefined. Either way the ticks then start again.
   */
  tick(out: Output): Promise<void> | undefined {
    if (--this.#ticks !== 0) return undefined;
    if (this.settings.yieldInterval === 0) {
      this.#ticks = TICKS_WITHOUT_YIELDING;
      return undefined;
    }
    this.#ticks = TICKS_PER_CLOCK_READ;
    // Output that is not a final result is a value something waits for at once, so the loop goes on.
    if (!out.mayYield || performance.now() < this.#nextYield) return undefined;
    return yieldToEventLoop().then(() => {
      this.#nextYield = performance.now() + this.settings.yieldInterval;
    });
  }

  /** Gives the listener a warning, once for each distinct text, so that a rule matched a thousand times warns once. */
  warn(code: string, message: string): void {
    if (this.hasWarningListener && this.#tryAddWarning(warningKey(code, message, undefined, undefined, PLAIN_WARNING)))
      this.#reportWarning(createXsltException(code, message));
  }

  /** Gives the listener a warning made in another run, such as one `fn:transform` starts, once as this run's own are. */
  passOnWarning(warning: XsltException): void {
    const { code, description, location, attribute, cause } = warning;
    const key = warningKey(code, description, location, attribute, cause !== undefined);
    if (this.#tryAddWarning(key)) this.#reportWarning(warning);
  }

  /**
   * Gives `fallback` for an error the stylesheet goes on from where `recovery` says, raising any other; the listener
   * is warned of it once per run for each location and error code.
   */
  recoverFrom<Value>(error: unknown, recovery: Recovery, fallback: Value): Value {
    if (!isRecoverableError(error)) throw error;
    if (!this.hasWarningListener) return fallback;
    const key = warningKey(error.code, error.description, recovery.location, recovery.attribute, RECOVERED_ERROR);
    if (this.#tryAddWarning(key)) this.#reportWarning(createRecoveryWarning(error, recovery));
    return fallback;
  }

  /** Adds a warning key, returning whether it was new in this run. */
  #tryAddWarning(key: string): boolean {
    if (this.#reportedWarnings.has(key)) return false;
    this.#reportedWarnings.add(key);
    return true;
  }

  /** Gives the listener a warning; what the listener throws ends the run. */
  #reportWarning(warning: XsltException): void {
    callListener(() => this.settings.listener.warning?.(warning));
  }

  /** Whether anything hears warnings, which decides whether the checks that only warn are worth making. */
  get hasWarningListener(): boolean {
    return this.settings.listener.warning !== undefined;
  }

  /** What is cached for the run under a key, made the first time it is asked for. */
  computeIfAbsent<Value>(key: object, compute: () => Value): Value {
    return computeIfAbsent(this.#runState as Map<object, Value>, key, compute);
  }

  /** What the run works out for each tree, cached under a key; weakly, so a tree the run is done with is let go of. */
  treeCache<Value>(key: object): WeakMap<Tree, Value> {
    return this.computeIfAbsent(key, createTreeCache) as WeakMap<Tree, Value>;
  }

  /**
   * What the run works out once for each tree under a key, as `compute` gives it the first time it is asked for;
   * `failCycle` raises the error for one whose computation asks for itself. One that fails is tried again when asked.
   */
  computeOncePerTree<Key extends object, Value>(
    key: Key,
    tree: Tree,
    compute: (key: Key, tree: Tree, transform: Transform) => Value,
    failCycle: (key: Key) => never
  ): Value {
    const values = this.treeCache<Value | typeof EVALUATING>(key);
    const cached = values.get(tree);
    if (cached !== undefined && cached !== EVALUATING) return cached as Value;
    return this.#computeForTree(values, key, tree, compute, failCycle);
  }

  /** Works out what `computeOncePerTree` has not cached yet; kept apart so that the cached path stays small. */
  #computeForTree<Key extends object, Value>(
    values: WeakMap<Tree, Value | typeof EVALUATING>,
    key: Key,
    tree: Tree,
    compute: (key: Key, tree: Tree, transform: Transform) => Value,
    failCycle: (key: Key) => never
  ): Value {
    if (values.get(tree) === EVALUATING) return failCycle(key);
    values.set(tree, EVALUATING);
    try {
      const value = compute(key, tree, this);
      values.set(tree, value);
      return value;
    } catch (error) {
      values.delete(tree);
      throw error;
    }
  }

  /** Items as the run reads them: each node in its tree's stripped copy by the rules, and none for a node stripping removes. */
  strippedSelection(items: XdmValue, rules = this.settings.spaceRules): XdmValue {
    if (!rules.some((rule) => rule.strips)) return items;
    return stripSelection(items, rules, this.treeCache<StrippedDocument>(rules));
  }

  /** An item as the run reads it: a node in its tree's stripped copy, undefined for one stripping removes. */
  strippedItem(item: XdmItem | undefined): XdmItem | undefined {
    return item && this.strippedSelection(new SingletonSequence(item)).at(0);
  }

  /**
   * Evaluates global variables in turn before a run that waits, for patterns, keys and accumulators to read;
   * one that fails is evaluated again where it is used, raising its error.
   */
  prefetchGlobals(indexes: readonly number[]): Awaitable<void> {
    return forEachIndex(indexes.length, (index) =>
      attempt(() => this.globalValue(indexes[index] as number), finished, finished)
    );
  }

  /** A global variable's value, evaluated the first time it is read, or a promise of it; XTDE0640 for one that depends on itself. */
  globalValue(index: number): Awaitable<XdmValue> {
    const cached = this.#globalValues[index];
    if (cached !== undefined && cached !== EVALUATING) return cached;
    const variable = this.settings.globals[index] as GlobalVariable;
    if (cached === EVALUATING)
      dynamicError('XTDE0640', `The variable $${displayName(variable.name)} depends on its own value`);
    this.#globalValues[index] = EVALUATING;
    // Left unmarked when it fails, so that reading it again raises its own error rather than XTDE0640.
    const fail = (error: unknown): never => {
      this.#globalValues[index] = undefined;
      // Located now, so that locating it again keeps the same error, which no `xsl:try` catches.
      const located = errorAtLocation(error, variable.location);
      if (typeof located === 'object' && located !== null) this.uncatchableErrors.add(located);
      throw located;
    };
    // A value that waits is given as its promise.
    return attempt(
      () => this.#evaluateGlobal(variable),
      (items) => (this.#globalValues[index] = items),
      fail
    );
  }

  /** A global's value: a parameter's supplied value converted to its type, or what its declaration gives, or a promise of it. */
  #evaluateGlobal(variable: GlobalVariable): Awaitable<XdmValue> {
    const supplied = variable.isParameter ? this.settings.parameters.get(variable.name) : undefined;
    if (supplied !== undefined)
      return parameterFromJS(supplied, variable.type, () => parameterRole(variable.name), this.settings.converters);
    if (variable.isRequired) failMissingParameter(variable.name);
    const item = variable.isInLibrary ? undefined : this.globalContextItem;
    // A global variable has no current template rule, and the unnamed mode is current, whatever asked for its value.
    return evaluateIn(variable.select, this.functionCall.context(item, 1, 1, createFrame(variable.frameSize)));
  }
}

/** The run a context belongs to. */
export function transformOf(context: CallContext): Transform {
  return (context.environment as TemplateCall).transform;
}

/** `forEachIndex` counting a tick before each step, so that an async run lets the event loop run as `forEachItem` does. */
export function forEachTickedIndex(
  count: number,
  out: Output,
  transform: Transform,
  step: (index: number) => Awaitable<void>,
  from = 0
): Awaitable<void> {
  for (let index = from; index < count; index++) {
    const pendingYield = transform.tick(out);
    if (pendingYield !== undefined)
      return pendingYield.then(() => forEachTickedIndex(count, out, transform, step, index));
    const pending = step(index);
    if (pending !== undefined) return pending.then(() => forEachTickedIndex(count, out, transform, step, index + 1));
  }
  return FINISHED;
}
