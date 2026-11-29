import type { Binding } from '@/expressions/expression';
import type { SequenceTypeMatcher } from '@/static/matchers';
import type { StaticContext } from '@/static/static-context';
import { ANY_ITEMS, type StaticType, typeOfSequenceType } from '@/types/static-type';

/** A variable in scope while building: its expanded key, its slot, what is known of its value, and how many bindings are in scope with it. */
interface BoundVariable {
  readonly key: string;
  readonly slot: number;
  readonly type: StaticType;
  readonly depth: number;
  readonly outer: BoundVariable | undefined;
}

/**
 * A part of an expression that is evaluated many times: a predicate, or the body of a loop. A
 * part of it that is the same each time is cached in a slot, which the predicate or the loop
 * clears as it starts.
 */
export interface RepeatedRegion {
  /** How many bindings were in scope around the region: a part that reads one bound deeper changes inside it. */
  readonly depth: number;
  /** The slots of the parts cached so far. */
  readonly slots: number[];
}

/**
 * A variable of the host's in scope where an expression is written, such as an XSLT local
 * variable: its expanded key, its slot, the type every value it holds has been converted to, if
 * declared, and the scope it was bound in. `used` is set when a reference to it is built, so that
 * a host can leave out one nothing reads.
 */
export interface VariableScope {
  readonly key: string;
  readonly slot: number;
  readonly type: SequenceTypeMatcher | undefined;
  readonly outer: VariableScope | undefined;
  used?: boolean;
}

/** A variable an expression reads: where its value is kept, and what is known of it. */
export interface VariableSlot {
  readonly slot: number;
  readonly type: StaticType;
}

/**
 * What the `Builder` keeps track of while it builds one expression: the static context, the
 * variables in scope with their slots, how many slots the expression needs, and the type of the
 * focus the part being built runs with.
 */
export class BuildContext {
  readonly staticContext: StaticContext;
  /** How many variable slots the expression needs; a binding takes the next one. */
  slotCount: number;
  /** Whether what has been built since this was last cleared may wait for a resource: it calls a function that may, or a function item. */
  isAsync = false;
  /**
   * The parts that may wait, taken out of the expression being built to be evaluated before it,
   * each with the slot its value is read from; undefined until there is one.
   */
  hoisted: Binding[] | undefined;
  /** Whether the expression being built has such parts taken out of it: any kind but those that keep them where they are. */
  hoists = false;
  /** The resources the expression names as literals, which asynchronous evaluation asks for first. */
  readonly resourceURIs: string[] = [];
  /** The deepest binding read by what has been built since this was last cleared: 0 for none but declared variables. */
  deepestBinding = 0;
  /** Whether what has been built since this was last cleared must be evaluated each time: it calls a function that must be, or makes or calls a function item. */
  isEachTime = false;
  /** The innermost predicate or loop body being built, or undefined outside any. */
  region: RepeatedRegion | undefined;
  /** The type of the context item where the part being built runs, or undefined when nothing is known of it. */
  focusType: StaticType | undefined;
  #scope: BoundVariable | undefined;
  readonly #hostScope: VariableScope | undefined;

  /** A context for an expression whose declared variables, and the host's in `hostScope`, take the first `slotCount` slots. */
  constructor(staticContext: StaticContext, slotCount: number, hostScope?: VariableScope) {
    this.staticContext = staticContext;
    this.slotCount = slotCount;
    this.#hostScope = hostScope;
  }

  /** Brings a variable into scope with a slot of its own; returns the slot. `unbind` takes it out again. */
  bind(key: string, type: StaticType): number {
    const slot = this.slotCount++;
    this.#scope = { key, slot, type, depth: this.depth + 1, outer: this.#scope };
    return slot;
  }

  /** Takes the variable bound last out of scope. */
  unbind(): void {
    this.#scope = this.#scope?.outer;
  }

  /** How many bindings are in scope. */
  get depth(): number {
    return this.#scope?.depth ?? 0;
  }

  /**
   * Builds a part that is evaluated many times, with the parts of it that are the same each time
   * cached; gives what was built and the slots to clear as the part starts again, undefined for none.
   * `depth` is how many bindings were in scope before those that change inside the part.
   */
  buildRepeated<Built>(depth: number, build: () => Built): { built: Built; slots: readonly number[] | undefined } {
    const outer = this.region;
    const region: RepeatedRegion = { depth, slots: [] };
    this.region = region;
    const built = build();
    this.region = outer;
    return { built, slots: region.slots.length === 0 ? undefined : region.slots };
  }

  /** The slot and type of the variable a key names: the nearest binding, the host's variable or the declared one; undefined for none. */
  findVariable(key: string): VariableSlot | undefined {
    for (let bound = this.#scope; bound !== undefined; bound = bound.outer) {
      if (bound.key !== key) continue;
      this.deepestBinding = Math.max(this.deepestBinding, bound.depth);
      return bound;
    }
    for (let hosted = this.#hostScope; hosted !== undefined; hosted = hosted.outer) {
      if (hosted.key !== key) continue;
      hosted.used = true;
      return { slot: hosted.slot, type: hosted.type === undefined ? ANY_ITEMS : typeOfSequenceType(hosted.type) };
    }
    const declared = this.staticContext.variables.get(key);
    if (declared === undefined) return undefined;
    return { slot: declared.slot, type: declared.type === undefined ? ANY_ITEMS : typeOfSequenceType(declared.type) };
  }

  /** Builds with another type of focus, and puts back the one before. */
  withFocusType<Built>(focusType: StaticType | undefined, build: () => Built): Built {
    const outer = this.focusType;
    this.focusType = focusType;
    // An error ends the build, and the context with it, so nothing is put back for one.
    const built = build();
    this.focusType = outer;
    return built;
  }
}
