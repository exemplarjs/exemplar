import {
  castAs,
  type ComparisonOptions,
  XdmAtomicValue,
  XdmError,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { sequenceOf, tryCastAs } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory, trimWhitespace } from '@exemplarjs/xml/internal';
import {
  after,
  atomize,
  type Awaitable,
  compareSortKeys,
  type DynamicContext,
  type EvaluationContext,
  type StringComparer,
} from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { type AttributeValue, CheckedReader } from '@/runtime/expressions/attribute-values';
import { type NameErrors, resolveName } from '@/runtime/names';
import type { Output } from '@/runtime/output/output';
import {
  SEQUENCE_FOCUS,
  evaluateRows,
  type KeyExpression,
  type KeyFocus,
  type KeyReader,
} from '@/runtime/sorting/key-rows';
import { transformOf } from '@/runtime/transform/transform';

const { double: DOUBLE_TYPE, string: STRING_TYPE, untypedAtomic: UNTYPED_ATOMIC_TYPE } = XS;

/** One `xsl:sort`: what gives each item's key, and how keys are ordered, read for each sort. */
export interface SortKey extends KeyExpression {
  /** The direction, 1 for ascending and -1 for descending, and the data type, `text`, `number` or undefined for the keys' own. */
  readonly order: AttributeValue<number>;
  readonly dataType: AttributeValue<string> | undefined;
  /** How text keys compare: by a collation, or a language and case order. */
  readonly comparer: AttributeValue<StringComparer>;
  /** Whether the sort is stable, which it always is, so it is read only to be checked; undefined without `stable`. */
  readonly stable: AttributeValue<boolean> | undefined;
}

/** What `order` may say, and the direction it sorts in. */
export const SORT_ORDERS: ReadonlyMap<string, number> = new Map(Object.entries({ ascending: 1, descending: -1 }));

/** The data types a sort key may name without a namespace. */
const DATA_TYPES: ReadonlySet<string> = new Set(['text', 'number']);

/** What reads `data-type`: `text`, `number`, or a name in a namespace (§13.1.2), resolved where it is written. */
export class DataTypeReader extends CheckedReader<string> {
  readonly evaluationContext: EvaluationContext;
  readonly location: Location | undefined;

  constructor(evaluationContext: EvaluationContext, location: Location | undefined) {
    super('data-type');
    this.evaluationContext = evaluationContext;
    this.location = location;
  }

  parse(text: string, codes: NameErrors): string | undefined {
    const trimmed = trimWhitespace(text);
    if (DATA_TYPES.has(trimmed)) return trimmed;
    const { namespaces } = this.evaluationContext;
    const { namespaceURI } = resolveName(trimmed, namespaces, '', codes, this.location, 'data-type');
    return namespaceURI === '' ? undefined : trimmed;
  }
}

/** A key as it is compared: undefined for an empty one, which sorts first. */
export type KeyValue = XdmAtomicValue | undefined;

/** An item's key: its one atomic value, as text or a number when the data type says so; XTTE1020 for more than one. */
function keyOf(value: XdmValue, dataType: string | undefined): KeyValue {
  const atoms = atomize(value);
  if (atoms.length > 1) dynamicError('XTTE1020', 'A sort key must be a single value');
  const atom = atoms[0];
  if (atom === undefined) return;
  // A number as `fn:number` makes it: NaN for one that is no number.
  if (dataType === 'number') return tryCastAs(atom, DOUBLE_TYPE) ?? XdmAtomicValue.double(Number.NaN);
  if (dataType === 'text' || atom.type === UNTYPED_ATOMIC_TYPE) return castAs(atom, STRING_TYPE);
  return atom;
}

/** Items sorted by their keys, the first key first; items with equal keys keep their order; a promise of them while a key waits. */
export function sortItems(
  items: XdmValue,
  keys: readonly SortKey[],
  context: DynamicContext,
  out: Output
): Awaitable<XdmValue> {
  return after(computeSortOrder(items, keys, context, out), (order) =>
    sequenceOf(order.map((index) => items.at(index) as XdmItem))
  );
}

/** What orders two rows of keys: negative when the first comes first, 0 when they are equal. */
type RowComparator = (first: readonly KeyValue[], second: readonly KeyValue[]) => number;

/** How rows of keys are read and ordered: what is kept of each key's value, and the comparison of two rows. */
export interface KeyOrder {
  readonly toKey: KeyReader<KeyValue>;
  readonly compare: RowComparator;
}

/**
 * How keys order rows, from each key's order, data type and collation evaluated with the instruction's focus,
 * before any item's keys; XTDE0030 for an order, data type or `stable` a key cannot have.
 */
export function keyOrderOf(keys: readonly SortKey[], context: DynamicContext): KeyOrder {
  keys[0]?.stable?.valueOf(context);
  const directions = keys.map((key) => key.order.valueOf(context));
  const dataTypes = keys.map((key) => key.dataType?.valueOf(context));
  const { implicitTimezone } = transformOf(context);
  const options = keys.map((key): ComparisonOptions => ({
    implicitTimezone,
    compareStrings: key.comparer.valueOf(context),
  }));
  // Key by key, each in its direction and its text by its collation.
  const compare: RowComparator = (first, second) => {
    for (let key = 0; key < directions.length; key++) {
      const compared =
        compareSortKeys(first[key], second[key], options[key] as ComparisonOptions) * (directions[key] as number);
      if (compared !== 0) return compared;
    }
    return 0;
  };
  return { toKey: (value, keyIndex) => keyOf(value, dataTypes[keyIndex]), compare };
}

/**
 * The order one or more sort keys put items in, as their indexes; a promise of it while a key waits. `focusOn` gives
 * what an item's keys are evaluated in, where that is not the item at its place, as the current group does.
 */
export function computeSortOrder(
  items: XdmValue,
  keys: readonly SortKey[],
  context: DynamicContext,
  out: Output,
  focusOn: KeyFocus = SEQUENCE_FOCUS
): Awaitable<number[]> {
  // The key attributes are read as the instruction runs, even with nothing to compare.
  const { toKey, compare } = keyOrderOf(keys, context);
  if (items.length <= 1) return Array.from({ length: items.length }, (_, index) => index);
  return after(evaluateRows({ items, keys, toKey, context, focusOn, out }), (rows) => sortRowIndexes(rows, compare));
}

/** The indexes of rows ordered by their keys, rows of equal keys in their order. */
function sortRowIndexes(rows: readonly KeyValue[][], compare: RowComparator): number[] {
  const order = Array.from(rows, (_, index) => index);
  try {
    order.sort((first, second) => compare(rows[first] as KeyValue[], rows[second] as KeyValue[]) || first - second);
  } catch (error) {
    // Keys that cannot be compared with each other, such as a date and a string.
    ErrorFactory.expect(error, XdmError);
    return dynamicError('XTDE1030', (error as XdmError).message, undefined, error);
  }
  return order;
}
