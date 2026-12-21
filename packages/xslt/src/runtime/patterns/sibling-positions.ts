import { NO_NODE, type Tree } from '@exemplarjs/xdm';

/** What has been counted among one parent's children: the child last counted, its position, and how many count once that is known. */
interface ChildCount {
  lastCountedChild: number;
  lastPosition: number;
  countedSize: number;
}

/** A count not yet made. */
const UNKNOWN_SIZE = -1;

/**
 * What one way of counting siblings has found in a tree, by parent, so that the next count goes on
 * from it. It serves one way of counting: what is counted must be the same at every call.
 */
export class SiblingMemo {
  #tree: Tree | undefined;
  readonly #countByParent = new Map<number, ChildCount>();

  /** What has been counted among the children of a node's parent; nothing yet for a new tree. */
  countOf(tree: Tree, node: number): ChildCount {
    if (tree !== this.#tree) {
      this.#tree = tree;
      this.#countByParent.clear();
    }
    const parent = tree.parent(node);
    let count = this.#countByParent.get(parent);
    if (count === undefined) {
      count = { lastCountedChild: NO_NODE, lastPosition: 0, countedSize: UNKNOWN_SIZE };
      this.#countByParent.set(parent, count);
    }
    return count;
  }
}

/** Whether a sibling, by its index in the tree, is counted. */
export type SiblingPredicate = (sibling: number) => boolean;

/**
 * A node's position, from 1, among its siblings that are counted, itself one of them. It is counted
 * back from the node, and only as far as the sibling a memo last counted, so that siblings counted one
 * after another are each walked once. Pass no memo when what is counted may differ between calls.
 */
export function positionAmongSiblings(
  tree: Tree,
  node: number,
  isCounted: SiblingPredicate,
  memo: SiblingMemo | undefined
): number {
  const count = memo?.countOf(tree, node);
  if (count?.lastCountedChild === node) return count.lastPosition;
  let position = 1;
  for (let sibling = tree.previousSibling(node); sibling !== NO_NODE; sibling = tree.previousSibling(sibling)) {
    if (sibling === count?.lastCountedChild) {
      position += count.lastPosition;
      break;
    }
    if (isCounted(sibling)) position++;
  }
  if (count !== undefined) {
    count.lastCountedChild = node;
    count.lastPosition = position;
  }
  return position;
}

/**
 * How many of a node's siblings are counted, itself one of them at `position`: those after it are
 * counted on from it, once for each parent while a memo holds the count.
 */
export function countSiblings(
  tree: Tree,
  node: number,
  position: number,
  isCounted: SiblingPredicate,
  memo: SiblingMemo | undefined
): number {
  const count = memo?.countOf(tree, node);
  if (count !== undefined && count.countedSize !== UNKNOWN_SIZE) return count.countedSize;
  let size = position;
  for (let sibling = tree.nextSibling(node); sibling !== NO_NODE; sibling = tree.nextSibling(sibling)) {
    if (isCounted(sibling)) size++;
  }
  if (count !== undefined) count.countedSize = size;
  return size;
}
