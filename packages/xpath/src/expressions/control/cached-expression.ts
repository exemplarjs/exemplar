import type { Tree, XdmValue } from '@exemplarjs/xdm';
import { Expression } from '@/expressions/expression';
import { type DynamicContext, READS_NOTHING } from '@/runtime/dynamic-context';

/** What a cached expression keeps in its slot: its value, truth, strings and string, as far as each has been asked for, and the tree they were read in. */
interface CacheEntry {
  readonly owner: CachedExpression;
  readonly tree: Tree | undefined;
  value: XdmValue | undefined;
  truth: boolean | undefined;
  strings: string[] | undefined;
  /** The first item's string once asked for; `hasString` tells a value with none from one not asked yet. */
  string: string | undefined;
  hasString: boolean;
}

/** Clears the slots of the cached expressions of a predicate or a loop, as it starts, so that each is evaluated again for it. */
export function clearSlots(slots: readonly number[] | undefined, { variables }: DynamicContext): void {
  if (slots === undefined) return;
  for (const slot of slots) variables[slot] = undefined as unknown as XdmValue;
}

/**
 * A part of a predicate or of a loop's body that is the same for every item, as `upper-case($code)`
 * is in `[contains(@type, upper-case($code))]`: it is evaluated when first asked, and its value
 * kept in a slot until the predicate or the loop clears it as it starts again. A part that reads
 * the root of its focus's tree is kept for that tree alone.
 */
export class CachedExpression extends Expression {
  readonly #expression: Expression;
  readonly #slot: number;
  readonly #isFocusFree: boolean;

  constructor(expression: Expression, slot: number) {
    super(expression.type, expression.reads);
    this.#expression = expression;
    this.#slot = slot;
    this.#isFocusFree = expression.reads === READS_NOTHING;
  }

  evaluate(context: DynamicContext): XdmValue {
    const entry = this.#entryFor(context, this.#treeOf(context));
    entry.value ??= this.#expression.evaluate(context);
    return entry.value;
  }

  override evaluateAsStrings(context: DynamicContext): string[] {
    const entry = this.#entryFor(context, this.#treeOf(context));
    entry.strings ??= this.#expression.evaluateAsStrings(context);
    return entry.strings;
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    const entry = this.#entryFor(context, this.#treeOf(context));
    if (!entry.hasString) {
      entry.string = this.#expression.evaluateAsString(context);
      entry.hasString = true;
    }
    return entry.string;
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    const entry = this.#entryFor(context, this.#treeOf(context));
    entry.truth ??= this.#expression.effectiveBooleanValue(context);
    return entry.truth;
  }

  /** The tree of the context item, for a part that reads its root; an item that is no node has none, and the part raises for it. */
  #treeOf(context: DynamicContext): Tree | undefined {
    if (this.#isFocusFree) return undefined;
    // A focus held by index gives its tree without its node being made.
    return context.tree ?? context.attributeTree ?? (context.item as { readonly tree?: Tree } | undefined)?.tree;
  }

  /** The slot's entry for a tree: what another expression left there is replaced, and what was read in another tree is dropped. */
  #entryFor(context: DynamicContext, tree: Tree | undefined): CacheEntry {
    let entry = context.variables[this.#slot] as unknown as CacheEntry | undefined;
    if (entry?.owner !== this || entry.tree !== tree) {
      entry = {
        owner: this,
        tree,
        value: undefined,
        truth: undefined,
        strings: undefined,
        string: undefined,
        hasString: false,
      };
      context.variables[this.#slot] = entry as unknown as XdmValue;
    }
    return entry;
  }
}
