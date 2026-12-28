/** Hooks the other exemplar packages share; not part of the public API. */
export { fieldsOf } from './date-time/calendar.ts';
export { timezoneFromOption, twoDigits } from './date-time/date-time-lexical.ts';
export {
  type CivilDate,
  DAYS_PER_WEEK,
  HOURS_PER_HALF_DAY,
  MINUTE_IN_SECONDS,
  MINUTES_PER_HOUR,
  dayNumber,
  floorModulo,
  isTimezone,
  timezoneSeconds,
} from './date-time/gregorian.ts';
export { adjustToTimezone } from './date-time/timezone-adjustment.ts';
export { parseDouble } from './numeric/double.ts';
export { isIntegerLexical } from './numeric/integer.ts';
export { NumericKind, numericKind, toDecimal, toDouble, toFloat } from './numeric/numeric-values.ts';
export { canonicalKeyOf, KeyTag } from './compare/canonical-key.ts';
export { compareBytes, formatHex } from './text/binary.ts';
export { numbersCompare } from './compare/value-comparison.ts';
export { countAllowed, singleElementChild } from './types/type-matching.ts';
export { uncheckedAtomicValue } from './values/atomic-value.ts';
export { arrayOfValues } from './structures/xdm-array.ts';
export { valueForCanonicalKey } from './structures/xdm-map.ts';
export { tryCastAs } from './casting/cast-table.ts';
export { lowerBound, ROOT_NODE } from './tree/tree.ts';
export { AttributePool, createNamespaceNode } from './tree/attribute-pool.ts';
export { createTextNode } from './tree/text-node.ts';
export {
  copyDeclarations,
  copyElementAsDocument,
  copyInScopeNamespaces,
  copyNodeStart,
  copyTreeWithout,
} from './tree/tree-copy.ts';
export { TreeWalker } from './tree/tree-walker.ts';
export {
  canBeOnAxis,
  DOWNWARD_AXES,
  type DownwardAxis,
  firstOrigin,
  isReachedFromAncestors,
  nodeListOnAxis,
} from './node/node-axes.ts';
export {
  ChildIterator,
  attributeNameCode,
  attributePasses,
  countAttributesMatching,
  IndexListIterator,
  passes as treeNodePasses,
} from './axes/axis.ts';
export {
  ChildCounts,
  filterIndexes,
  hasNodeIndex,
  inIndexOrder,
  mergeIndexes,
  onlyNodeIndex,
  orderedIndexesOf,
  outermostIndexes,
  sharedTree,
} from './tree/node-indexes.ts';
export { scientific } from './numeric/double.ts';
export { isStringLike, isTextType } from './text/string-values.ts';
export { absoluteDecimal, powerOfTen } from './numeric/decimal.ts';
export { numberAsBoolean } from './casting/numeric-casts.ts';
export {
  appendItems,
  ArraySequence,
  concatenated,
  itemsOf,
  NodeSequence,
  nodeSequenceOf,
  removedAt,
  reversed,
  sequenceOf,
  SingletonSequence,
  sliced,
} from './values/xdm-value.ts';
