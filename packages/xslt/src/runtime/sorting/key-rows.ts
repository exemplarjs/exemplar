import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { after, type Awaitable, type DynamicContext, type Expression } from '@exemplarjs/xpath/internal';
import { evaluateIn } from '@/runtime/core';
import type { Output } from '@/runtime/output/output';
import { forEachTickedIndex, transformOf } from '@/runtime/transform/transform';

/** What gives one key of each item, as sorting, merging and grouping read it. */
export interface KeyExpression {
  readonly select: Expression;
}

/** What is kept of a key's value, by the key's index, as it is evaluated. */
export type KeyReader<Key> = (value: XdmValue, keyIndex: number) => Key;

/** What the keys of the item at an index are evaluated in: a frame moved to it among `size` items, or a focus of its own. */
export type KeyFocus = (frame: DynamicContext, items: XdmValue, index: number, size: number) => DynamicContext;

/** Each item at its place among the items, as sorting and grouping evaluate keys. */
export const SEQUENCE_FOCUS: KeyFocus = (frame, items, index, size) => {
  frame.moveToItemIn(items, index, size);
  return frame;
};

/** Each item alone, at position 1 of 1, as merging evaluates keys. */
export const SINGLE_ITEM_FOCUS: KeyFocus = (frame, items, index) => {
  frame.moveToItem(items.at(index) as XdmItem);
  return frame;
};

/** What key rows are read for: the items, what gives each key and what is kept of its value, and where the keys are evaluated. */
export interface KeyEvaluation<Key> {
  readonly items: XdmValue;
  readonly keys: readonly KeyExpression[];
  readonly toKey: KeyReader<Key>;
  readonly context: DynamicContext;
  readonly focusOn: KeyFocus;
  /** The output of the instruction that reads the keys, which says whether the run may yield while they are evaluated. */
  readonly out: Output;
}

/** The keys of each item, in item order; a promise of them while a key waits. */
export function evaluateRows<Key>(evaluation: KeyEvaluation<Key>): Awaitable<Key[][]> {
  const { items, context, focusOn, out } = evaluation;
  // One frame moved from item to item: an item's keys are in its row before the next item's are asked for.
  const frame = context.newFrame();
  const size = items.length;
  const rows: Key[][] = [];
  const pending = forEachTickedIndex(size, out, transformOf(frame), (index) => {
    const row: Key[] = [];
    rows.push(row);
    return evaluateRow(evaluation, focusOn(frame, items, index, size), row, 0);
  });
  return after(pending, () => rows);
}

/** Evaluates the keys of one item from a key on into its row; a promise while one waits. */
function evaluateRow<Key>(
  evaluation: KeyEvaluation<Key>,
  focus: DynamicContext,
  row: Key[],
  from: number
): Awaitable<void> {
  const { keys, toKey } = evaluation;
  for (let keyIndex = from; keyIndex < keys.length; keyIndex++) {
    const { select } = keys[keyIndex] as KeyExpression;
    const value = select.isAsync ? evaluateIn(select, focus) : select.evaluate(focus);
    if (value instanceof Promise) {
      return value.then((resolved) => {
        row.push(toKey(resolved, keyIndex));
        return evaluateRow(evaluation, focus, row, keyIndex + 1);
      });
    }
    row.push(toKey(value, keyIndex));
  }
  return undefined;
}
