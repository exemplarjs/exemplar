import { NodeKind } from '@/node-kind';
import { NO_NODE, ROOT_NODE, type Tree } from './tree.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT, ELEMENT } = NodeKind;

/**
 * Walks a node and its subtree in document order: each node as it starts, and each document or
 * element again as it ends. What follows the walk decides what to make of each, and may leave a
 * node out with its content, so one walk serves copying, filtering and visiting alike. A walk that
 * wants no ends steps with `nextStart` throughout, in place of `next`.
 *
 * ```ts
 * const walker = new TreeWalker(tree);
 * while (walker.next()) {
 *   if (walker.isEnd) builder.endElement();
 *   else copyNodeStart(tree, walker.node, builder);
 * }
 * ```
 */
export class TreeWalker {
  /** The node the walk is at: starting, or ending when `isEnd`. */
  node = NO_NODE;
  /** Whether the walk is at the end of `node`, a document or element whose content it has passed. */
  isEnd = false;
  // Plain fields rather than `#` ones, as every step reads them.
  private readonly kinds: Uint8Array;
  private readonly ends: Int32Array;
  private readonly parents: Int32Array;
  private readonly top: number;
  /** The first node after the subtree. */
  private readonly limit: number;
  /** The node that starts next. */
  private nextNode: number;
  /** The innermost document or element started and not ended, or NO_NODE, and where it ends; its parent is the next one out. */
  private innermost = NO_NODE;
  private innermostEnd = NO_NODE;

  constructor(tree: Tree, top = ROOT_NODE) {
    this.kinds = tree.kinds;
    this.ends = tree.ends;
    this.parents = tree.parents;
    this.top = top;
    this.nextNode = top;
    this.limit = tree.ends[top] as number;
  }

  /** Moves to the next start or end; false once the subtree is passed. */
  next(): boolean {
    const nextNode = this.nextNode;
    if (nextNode === this.innermostEnd) {
      this.node = this.innermost;
      this.isEnd = true;
      this.leave();
      return true;
    }
    if (nextNode === this.limit) return false;
    this.node = nextNode;
    this.isEnd = false;
    this.nextNode = nextNode + 1;
    const kind = this.kinds[nextNode];
    if (kind === ELEMENT || kind === DOCUMENT) {
      this.innermost = nextNode;
      this.innermostEnd = this.ends[nextNode] as number;
    }
    return true;
  }

  /** Moves to the next start, in a walk that wants no ends; false once the subtree is passed. */
  nextStart(): boolean {
    const nextNode = this.nextNode;
    if (nextNode === this.limit) return false;
    this.node = nextNode;
    this.nextNode = nextNode + 1;
    return true;
  }

  /** Leaves out the node that has just started, with its content: no end comes for it. */
  skip(): void {
    this.nextNode = this.ends[this.node] as number;
    if (this.innermost === this.node) this.leave();
  }

  /** Leaves the innermost open document or element: the one around it is then innermost, or none at the top of the walk. */
  private leave(): void {
    if (this.innermost === this.top) {
      this.innermost = NO_NODE;
      this.innermostEnd = NO_NODE;
    } else {
      const outer = this.parents[this.innermost] as number;
      this.innermost = outer;
      this.innermostEnd = this.ends[outer] as number;
    }
  }
}
