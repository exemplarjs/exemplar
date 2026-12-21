import type { Binding } from '@/expressions/expression';
import type { StaticContext } from '@/static/static-context';
import type { StaticType } from '@/types/static-type';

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
 * A variable in scope where an expression is written, bound in it or by the host, such as an XSLT
 * local variable: its expanded key, its slot, what is known of every value it holds, and the scope it
 * was bound in. `used` is set when a reference to it is built, so that a host can leave out one
 * nothing reads.
 */
export interface VariableScope {
  readonly key: string;
  readonly slot: number;
  readonly type: StaticType;
  /** How many of the expression's bindings are in scope with it; undefined for the host's. */
  readonly depth?: number;
  readonly outer: VariableScope | undefined;
  used?: boolean;
}

/** What the builder has found out about the expression it is building, from the subexpressions built so far. */
export class StaticProperties {
  /** Whether it may wait for a resource: it calls a function that may, or a function item. */
  isAsync = false;
  /** Whether its value must not be cached for a loop: it calls a function every call of which must run, or makes or calls a function item. */
  preventsCaching = false;
  /** The depth of the deepest variable binding it reads: 0 for none but the host's. */
  maxBindingDepth = 0;
  /** Whether its asynchronous subexpressions are hoisted out of it: true for any kind but those that await them in place. */
  readonly hoistsAsync: boolean;
  /** The subexpressions hoisted out of it, to be evaluated before it, each with the slot its value is read from; undefined for none. */
  hoistedBindings: Binding[] | undefined;

  constructor(hoistsAsync = false) {
    this.hoistsAsync = hoistsAsync;
  }
}

/**
 * What the builder keeps track of while it builds one expression: the static context, the
 * variables in scope with their slots, how many slots the expression needs, and the type of the
 * focus the part being built runs with.
 */
export class BuildContext {
  readonly staticContext: StaticContext;
  /** How many variable slots the expression needs; a binding takes the next one. */
  slotCount: number;
  /** The static properties of the expression being built. */
  staticProperties = new StaticProperties();
  /** The resources the expression names as literals, which asynchronous evaluation asks for first. */
  readonly resourceURIs: string[] = [];
  /** Whether the part being built is in the body of an inline function, which runs only as a function item. */
  isInInlineFunction = false;
  /** The innermost predicate or loop body being built, or undefined outside any. */
  region: RepeatedRegion | undefined;
  /** The type of the context item where the part being built runs, or undefined when nothing is known of it. */
  focusType: StaticType | undefined;
  /** The variables in scope, the nearest first, the host's after the expression's own. */
  #scope: VariableScope | undefined;

  /** A context for an expression whose host takes the first `slotCount` slots, with its variables in scope in `hostScope`. */
  constructor(staticContext: StaticContext, slotCount: number, hostScope?: VariableScope) {
    this.staticContext = staticContext;
    this.slotCount = slotCount;
    this.#scope = hostScope;
  }

  /** Brings a variable into scope with a slot of its own; returns the slot. `unbind` takes it out again. */
  bind(key: string, type: StaticType): number {
    const slot = this.slotCount++;
    this.#scope = { key, slot, type, depth: this.depth + 1, outer: this.#scope };
    return slot;
  }

  /** Takes the variables bound last, one unless `count` says more, out of scope. */
  unbind(count = 1): void {
    for (let left = count; left > 0; left--) this.#scope = this.#scope?.outer;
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

  /** The variable a key names: the nearest binding, or the host's; undefined for none. */
  findVariable(key: string): VariableScope | undefined {
    for (let bound = this.#scope; bound !== undefined; bound = bound.outer) {
      if (bound.key !== key) continue;
      bound.used = true;
      this.staticProperties.maxBindingDepth = Math.max(this.staticProperties.maxBindingDepth, bound.depth ?? 0);
      return bound;
    }
    return undefined;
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
