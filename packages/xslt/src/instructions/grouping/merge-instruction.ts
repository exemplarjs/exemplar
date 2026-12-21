import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { after, type Awaitable, type DynamicContext, mapIndexes } from '@exemplarjs/xpath/internal';
import { dynamicError, failConversion } from '@/errors';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import { SINGLE_ITEM_FOCUS, evaluateRows, type KeyReader } from '@/runtime/sorting/key-rows';
import { keyOrderOf, type KeyValue } from '@/runtime/sorting/sorting';
import type { MergeGroup } from '@/runtime/templates/template-call';
import { forEachTickedIndex, transformOf } from '@/runtime/transform/transform';
import { Instruction, runInstruction } from '../instruction.ts';
import type { MergeSource } from './merge-sources.ts';

/** An item to merge, with its keys and the name of the source it came from. */
interface MergeEntry {
  readonly item: XdmItem;
  readonly keys: readonly KeyValue[];
  readonly sourceName: string;
}

/** Compares the keys of two entries. */
type EntryComparer = (first: MergeEntry, second: MergeEntry) => number;

/**
 * `xsl:merge`: the input sequences of its merge sources, each already in key order, merged into one; the merge action
 * runs once for each group of items with equal keys, the group current in its slot.
 */
export class MergeInstruction extends Instruction {
  readonly sources: readonly MergeSource[];
  /** Whether every source orders its keys alike; XTDE2210 as it runs where they do not. */
  readonly hasSameKeyOrder: AttributeValue<boolean>;
  /** The slot the current merge group is in, which `current-merge-group()` and `current-merge-key()` read. */
  readonly slot: number;
  readonly action: Instruction;

  constructor(
    location: Location | undefined,
    sources: readonly MergeSource[],
    hasSameKeyOrder: AttributeValue<boolean>,
    slot: number,
    action: Instruction
  ) {
    super(location);
    this.sources = sources;
    this.hasSameKeyOrder = hasSameKeyOrder;
    this.slot = slot;
    this.action = action;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { sources } = this;
    if (!this.hasSameKeyOrder.valueOf(context))
      dynamicError('XTDE2210', 'The merge keys of every xsl:merge-source must be ordered alike');
    const { toKey, compare: compareRows } = keyOrderOf((sources[0] as MergeSource).keys, context);
    const compare: EntryComparer = (entry, other) => {
      try {
        return compareRows(entry.keys, other.keys);
      } catch (error) {
        // Keys of types that cannot be compared are an error of the merge.
        return failConversion('XTTE2230', error);
      }
    };
    const entries = this.entriesOf(context, out, toKey, compare);
    if (entries instanceof Promise) return entries.then((resolved) => this.merge(resolved, compare, context, out));
    return this.merge(entries, compare, context, out);
  }

  /**
   * The entries of every input sequence of every source, each sequence checked to be in key order, or sorted when the
   * source says so; a promise of them while an input or a key is read.
   */
  entriesOf(
    context: DynamicContext,
    out: Output,
    toKey: KeyReader<KeyValue>,
    compare: EntryComparer
  ): Awaitable<MergeEntry[]> {
    const { sources } = this;
    const entries: MergeEntry[] = [];
    // Each source's input sequences are read, then their keys, each waited for in turn.
    const collected = mapIndexes(sources.length, (sourceIndex) => {
      const source = sources[sourceIndex] as MergeSource;
      return after(source.inputs(context), (sequences) =>
        mapIndexes(sequences.length, (index) => {
          const input = sequences[index] as XdmValue;
          const rows = evaluateRows({
            items: input,
            keys: source.keys,
            toKey,
            context,
            focusOn: SINGLE_ITEM_FOCUS,
            out,
          });
          return after(rows, (keys) => {
            const inputEntries = keys.map((itemKeys, position): MergeEntry => ({
              item: input.at(position) as XdmItem,
              keys: itemKeys,
              sourceName: source.name,
            }));
            if (source.sortsBeforeMerge) inputEntries.sort(compare);
            else if (
              inputEntries.some(
                (entry, position) => position > 0 && compare(inputEntries[position - 1] as MergeEntry, entry) > 0
              )
            )
              dynamicError('XTDE2220', 'The input to xsl:merge is not in the order of its merge keys');
            for (const entry of inputEntries) entries.push(entry);
          });
        })
      );
    });
    return after(collected, () => entries);
  }

  /** Merges the entries into groups of equal keys and runs the action for each in turn, its group current. */
  merge(entries: MergeEntry[], compare: EntryComparer, context: DynamicContext, out: Output): Awaitable<void> {
    // The sort is stable, so items of equal keys stay in the order of the sources, then of their input.
    entries.sort(compare);
    const groups: MergeEntry[][] = [];
    for (const entry of entries) {
      const lastGroup = groups.at(-1);
      if (lastGroup !== undefined && compare(lastGroup[0] as MergeEntry, entry) === 0) lastGroup.push(entry);
      else groups.push([entry]);
    }
    const { slot, action } = this;
    return forEachTickedIndex(groups.length, out, transformOf(context), (index) => {
      const group = groups[index] as MergeEntry[];
      const firstEntry = group[0] as MergeEntry;
      const current: MergeGroup = {
        items: sequenceOf(group.map((entry) => entry.item)),
        sourceNames: group.map((entry) => entry.sourceName),
        key: sequenceOf(firstEntry.keys.filter((key) => key !== undefined)),
      };
      // The slot holds the merge group itself, which current-merge-group() and current-merge-key() read.
      context.variables[slot] = current as unknown as XdmValue;
      return runInstruction(action, context.withFocus(firstEntry.item, index + 1, groups.length), out);
    });
  }
}
