import type { XdmAtomicValue, XdmItem, XdmValue } from '@exemplarjs/xdm';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import {
  after,
  AtomicKeyIndex,
  atomize,
  type Awaitable,
  type Collation,
  createIndexKeyFunction,
  type DynamicContext,
  type Expression,
  type IndexKeyFunction,
  keysEqual,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import type { Matcher } from '@/runtime/patterns/patterns';
import { SEQUENCE_FOCUS, evaluateRows, type KeyExpression, type KeyReader } from '@/runtime/sorting/key-rows';
import type { Group } from '@/runtime/templates/template-call';
import { forEachTickedIndex, transformOf } from '@/runtime/transform/transform';

/** What splits the population of an `xsl:for-each-group` into groups (XSLT §14.5). */
export interface Grouper {
  /** Splits a population into groups; a promise of them while a key waits. */
  split(population: XdmValue, context: DynamicContext, out: Output): Awaitable<Group[]>;
}

/** A group while items are added to it: its items so far, and its grouping key when it is made by one. */
interface OpenGroup {
  readonly items: XdmItem[];
  readonly key: readonly XdmAtomicValue[] | undefined;
}

/** A group of `group-by`, with the position of the item added last, so that an item two of whose keys lead to it joins once. */
interface IndexedGroup extends OpenGroup {
  lastPosition: number;
}

/** Groups with every item added, their items and keys as sequences. */
function closeGroups(groups: readonly OpenGroup[]): Group[] {
  return groups.map(({ items, key }) => ({ items: sequenceOf(items), key: key && sequenceOf(key) }));
}

/** A `group-adjacent` key that is not composite, atomized; XTTE1100 for one that is not a single value. */
const atomizeAdjacentKey: KeyReader<XdmAtomicValue[]> = (value) => {
  const values = atomize(value);
  if (values.length !== 1) dynamicError('XTTE1100', 'A group-adjacent key must be a single value');
  return values;
};

/** The groups of `group-by`, in order of first appearance, and what finds each by its key. */
class GroupIndex {
  readonly groups: IndexedGroup[] = [];
  readonly #groupsByKey: AtomicKeyIndex<IndexedGroup>;

  constructor(indexKeyOf: IndexKeyFunction) {
    this.#groupsByKey = new AtomicKeyIndex(indexKeyOf);
  }

  /** Puts the item at a position in the group of a key, making the group when the key is the first of its kind; of groups `eq` makes equal, the first (§14.5). */
  add(item: XdmItem, position: number, key: readonly XdmAtomicValue[]): void {
    const group = this.#groupsByKey.computeIfAbsent(key, () => this.#openGroup(item, position, key));
    // An item joins a group once, however many of its keys lead there; the same item at another position joins again.
    if (group.lastPosition === position) return;
    group.items.push(item);
    group.lastPosition = position;
  }

  /** Starts the group of a key with its first item. */
  #openGroup(item: XdmItem, position: number, key: readonly XdmAtomicValue[]): IndexedGroup {
    const group = { items: [item], key, lastPosition: position };
    this.groups.push(group);
    return group;
  }
}

/** `group-by`: an item joins the group of each of its key values, groups in order of first appearance; a composite key is one value. */
function groupBy(
  population: XdmValue,
  keys: readonly XdmAtomicValue[][],
  indexKeyOf: IndexKeyFunction,
  isComposite: boolean
): Group[] {
  const index = new GroupIndex(indexKeyOf);
  for (const [position, values] of keys.entries()) {
    const item = population.at(position) as XdmItem;
    if (isComposite) index.add(item, position, values);
    else for (const value of values) index.add(item, position, [value]);
  }
  return closeGroups(index.groups);
}

/** `group-adjacent`: a run of items with the same key is one group. */
function groupAdjacent(population: XdmValue, keys: readonly XdmAtomicValue[][], indexKeyOf: IndexKeyFunction): Group[] {
  const groups: OpenGroup[] = [];
  let previousValues: XdmAtomicValue[] | undefined;
  for (const [index, values] of keys.entries()) {
    const item = population.at(index) as XdmItem;
    // Each key is compared with the key of the item before, not with the group's first.
    if (previousValues !== undefined && keysEqual(previousValues, values, indexKeyOf))
      (groups.at(-1) as OpenGroup).items.push(item);
    else groups.push({ items: [item], key: values });
    previousValues = values;
  }
  return closeGroups(groups);
}

/** `group-by` and `group-adjacent`: groups by the key each item gives. */
export class KeyGrouper implements Grouper {
  /** The key, as the one key of each item's row. */
  readonly keys: readonly KeyExpression[];
  /** The collation keys compare by. */
  readonly collation: AttributeValue<Collation>;
  readonly isAdjacent: boolean;
  /** Whether a key of several values is one composite value (`composite="yes"`). */
  readonly isComposite: boolean;
  /** What is kept of each item's key: its atomized value, checked to be one value for `group-adjacent` that is not composite. */
  readonly toKey: KeyReader<XdmAtomicValue[]>;

  constructor(key: Expression, collation: AttributeValue<Collation>, isAdjacent: boolean, isComposite: boolean) {
    this.keys = [{ select: key }];
    this.collation = collation;
    this.isAdjacent = isAdjacent;
    this.isComposite = isComposite;
    this.toKey = isAdjacent && !isComposite ? atomizeAdjacentKey : atomize;
  }

  split(population: XdmValue, context: DynamicContext, out: Output): Awaitable<Group[]> {
    const { keys, toKey } = this;
    const indexKeyOf = createIndexKeyFunction(this.collation.valueOf(context), transformOf(context).implicitTimezone);
    const evaluated = evaluateRows({ items: population, keys, toKey, context, focusOn: SEQUENCE_FOCUS, out });
    return after(evaluated, (rows) => {
      // Each row holds the item's one key.
      const itemKeys = rows.map(([key]) => key as XdmAtomicValue[]);
      return this.isAdjacent
        ? groupAdjacent(population, itemKeys, indexKeyOf)
        : groupBy(population, itemKeys, indexKeyOf, this.isComposite);
    });
  }
}

/** `group-starting-with` and `group-ending-with`: a group starts at, or ends with, each item the pattern matches. */
export class PatternGrouper implements Grouper {
  readonly matcher: Matcher;
  readonly isStartingWith: boolean;

  constructor(matcher: Matcher, isStartingWith: boolean) {
    this.matcher = matcher;
    this.isStartingWith = isStartingWith;
  }

  split(population: XdmValue, context: DynamicContext, out: Output): Awaitable<Group[]> {
    const transform = transformOf(context);
    const { matcher, isStartingWith } = this;
    const groups: OpenGroup[] = [];
    let isGroupOpen = false;
    /** Puts an item in a new group or the open one, by whether the pattern matches it. */
    const addItem = (index: number): void => {
      const item = population.at(index) as XdmItem;
      const matches = matcher.matches(item, transform, context.variables);
      if (!isGroupOpen || (isStartingWith && matches)) groups.push({ items: [], key: undefined });
      (groups.at(-1) as OpenGroup).items.push(item);
      isGroupOpen = isStartingWith || !matches;
    };
    return after(forEachTickedIndex(population.length, out, transform, addItem), () => closeGroups(groups));
  }
}
