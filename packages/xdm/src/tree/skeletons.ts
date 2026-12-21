import { NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { Columns } from './columns.ts';
import { NO_NODE } from './tree.ts';

/** The node columns, by index among the Int32 columns and among the Uint8 ones. */
export const NodeInt32Column = { PARENTS: 0, ENDS: 1, NAME_CODES: 2, TEXT_OFFSETS: 3, ATTRIBUTE_OFFSETS: 4 } as const;
export const NodeUint8Column = { KINDS: 0 } as const;
const NODE_INT32_COLUMNS = Object.keys(NodeInt32Column).length;
const NODE_UINT8_COLUMNS = Object.keys(NodeUint8Column).length;

/**
 * A skeleton: the node columns small trees share for their bare structure, never written to. It holds nodes of
 * `kinds`, the first the root of the rest, with room for the end entries.
 */
function buildSkeleton(kinds: readonly NodeKind[]): Columns {
  const size = kinds.length;
  const skeleton = new Columns(size + 1, NODE_INT32_COLUMNS, NODE_UINT8_COLUMNS);
  skeleton.uint8At(NodeUint8Column.KINDS).set(kinds);
  skeleton.int32At(NodeInt32Column.PARENTS).set(kinds.map((_, node) => (node === 0 ? NO_NODE : 0)));
  // Every node ends with the skeleton, as the root holds the rest and its one child is last.
  skeleton.int32At(NodeInt32Column.ENDS).fill(size, 0, size);
  skeleton.int32At(NodeInt32Column.NAME_CODES).fill(NO_NAME, 0, size);
  return skeleton;
}

/** The skeletons trees share instead of making columns: no node yet, a document, a document holding one text node, and a lone text node. */
export const EMPTY_SKELETON = buildSkeleton([]);
export const DOCUMENT_SKELETON = buildSkeleton([NodeKind.DOCUMENT]);
export const DOCUMENT_TEXT_SKELETON = buildSkeleton([NodeKind.DOCUMENT, NodeKind.TEXT]);
export const TEXT_SKELETON = buildSkeleton([NodeKind.TEXT]);

/** Text shorter than this shares its offsets; longer text gets offsets of its own. */
const SHARED_TEXT_LENGTH_LIMIT = 256;

/** The most nodes a tree with shared text offsets has: a document holding one text node. */
const MAX_SHARED_NODES = 2;

/** Text offsets for a tree of `size` nodes whose every node's text starts at 0, the text ending at `textLength`. */
function textOffsets(size: number, textLength: number): Int32Array {
  const offsets = new Int32Array(size + 1);
  offsets[size] = textLength;
  return offsets;
}

/** The shared text offsets, by the tree's size and then the length of its text. */
const SHARED_TEXT_OFFSETS = Array.from({ length: MAX_SHARED_NODES + 1 }, (_, size) =>
  Array.from({ length: SHARED_TEXT_LENGTH_LIMIT }, (_, length) => textOffsets(size, length))
);

/**
 * The text offsets of a tree of at most two nodes whose every node's text starts at 0: a lone text node, a document
 * alone, or a document holding one text node. Short text shares them, so they must never be changed.
 */
export function sharedTextOffsets(size: number, textLength: number): Int32Array {
  if (textLength >= SHARED_TEXT_LENGTH_LIMIT) return textOffsets(size, textLength);
  return (SHARED_TEXT_OFFSETS[size] as Int32Array[])[textLength] as Int32Array;
}
