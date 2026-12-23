import type { XdmItem, XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import {
  after,
  type Awaitable,
  type DynamicContext,
  type Expression,
  locateRejection,
} from '@exemplarjs/xpath/internal';
import type { GroupSlots } from '@/compile/frame';
import type { Output } from '@/runtime/output/output';
import { computeSortOrder, type SortKey } from '@/runtime/sorting/sorting';
import { callOf, type Group } from '@/runtime/templates/template-call';
import { forEachTickedIndex, transformOf } from '@/runtime/transform/transform';
import { errorAtInstruction, type Instruction, SelectInstruction } from '../instruction.ts';
import type { Grouper } from './groupers.ts';

/** Makes a group current in its slots, where `current-group()` and `current-grouping-key()` read it; none for undefined. */
function enterGroup(group: Group | undefined, slots: GroupSlots, variables: XdmValue[]): void {
  // An empty slot is one with no group or, for a group made by a pattern, no grouping key.
  variables[slots.items] = group?.items as XdmValue;
  variables[slots.key] = group?.key as XdmValue;
}

/**
 * `xsl:for-each-group`: the selected items split into groups, and the body run once for each, sorted first when it
 * has `xsl:sort`. The sort keys and the body see the group being sorted or processed as the current group.
 */
export class ForEachGroupInstruction extends SelectInstruction {
  readonly grouper: Grouper;
  readonly sortKeys: readonly SortKey[];
  readonly body: Instruction;
  readonly groupSlots: GroupSlots;

  constructor(
    location: Location | undefined,
    select: Expression,
    grouper: Grouper,
    sortKeys: readonly SortKey[],
    body: Instruction,
    groupSlots: GroupSlots
  ) {
    super(location, select);
    this.grouper = grouper;
    this.sortKeys = sortKeys;
    this.body = body;
    this.groupSlots = groupSlots;
  }

  consume(population: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    const unsortedGroups = this.grouper.split(population, context, out);
    const groups =
      unsortedGroups instanceof Promise
        ? unsortedGroups.then((resolved) => this.sortGroups(resolved, context, out))
        : this.sortGroups(unsortedGroups, context, out);
    if (groups instanceof Promise) return groups.then((resolved) => this.runGroups(resolved, context, out));
    return this.runGroups(groups, context, out);
  }

  /** The groups in the order their sort keys give, or as they are without any, each the current group while its keys are read. */
  sortGroups(groups: Group[], context: DynamicContext, out: Output): Awaitable<Group[]> {
    // No group is current until one is entered, whatever an earlier run of this instruction left.
    enterGroup(undefined, this.groupSlots, context.variables);
    if (this.sortKeys.length === 0) return groups;
    const firstItems = sequenceOf(groups.map((group) => group.items.at(0) as XdmItem));
    const order = computeSortOrder(firstItems, this.sortKeys, context, out, (_frame, _items, index) =>
      this.focusOn(groups, index, context)
    );
    return after(order, (indexes) => indexes.map((index) => groups[index] as Group));
  }

  /** Makes a group current, in its slots and on the call, where called templates find it; gives the focus on its first item. */
  focusOn(groups: readonly Group[], index: number, context: DynamicContext): DynamicContext {
    const group = groups[index] as Group;
    enterGroup(group, this.groupSlots, context.variables);
    return callOf(context)
      .withGroup(group)
      .context(group.items.at(0), index + 1, groups.length, context.variables);
  }

  /** Runs the body for each group in turn, each the current group while it runs. */
  runGroups(groups: readonly Group[], context: DynamicContext, out: Output): Awaitable<void> {
    const { body } = this;
    return forEachTickedIndex(groups.length, out, transformOf(context), (index) => {
      const focus = this.focusOn(groups, index, context);
      try {
        return locateRejection(body.run(focus, out), errorAtInstruction, body);
      } catch (error) {
        throw errorAtInstruction(error, body);
      }
    });
  }
}
