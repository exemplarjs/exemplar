import { isNode, NO_NODE, NodeKind, type Tree, type XdmItem, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { hasNodeIndex, NodeSequence } from '@exemplarjs/xdm/internal';
import type { TraceMessage } from '@/api/evaluation-options';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { ResourcePool } from './resources.ts';

const { ATTRIBUTE } = NodeKind;

/** What stays the same for one evaluation of an expression: the clock, the implicit timezone, the resources read, and where traces go. */
export interface Environment {
  /** The current date and time, fixed for the evaluation. */
  readonly currentDateTime: Date;
  /** The implicit timezone, in minutes east of UTC. */
  readonly implicitTimezone: number;
  /** The documents, text and collections read, and the resolvers they are read through. */
  readonly resources: ResourcePool;
  /** Gives the evaluation's listener what `fn:trace` was called with. */
  trace(message: TraceMessage): void;
}

/**
 * The dynamic context an expression runs in: the focus (the context item, its position and the
 * size of the sequence it came from), the values of variables by slot, and the environment.
 *
 * A focus on a node that has a node index is held as its tree and index, so a step reads it
 * without a node object, and an attribute as its tree and attribute index; the item is made only
 * when an expression asks for it. A loop that evaluates an expression for item after item takes one
 * frame (`newFrame`) and moves it from item to item, rather than making a context for each. A frame
 * is moved only once what was asked of it at the item before is used up. What outlives its item's
 * turn takes a copy of the focus (`copy`), as a function item from `name#0` does.
 *
 * @example
 * const context = new DynamicContext(document, 1, 1, [], environment);
 * context.withFocus(child, 2, 5).position; // 2
 * const frame = context.newFrame();
 * frame.moveToNode(tree, 7); // the focus is node 7 of `tree`; no XdmNode is made
 */
export class DynamicContext {
  /** The context item once made; for a focus held by index, made when first asked for. */
  #item: XdmItem | undefined;
  /** The tree of the focus node when the focus has a node index in it; else undefined. Set only by `moveToNode` and `moveToItem`. */
  tree: Tree | undefined;
  /** The focus node's index in `tree`, or NO_NODE. Set only by `moveToNode` and `moveToItem`. */
  node: number;
  /** The tree of the focus when it is an attribute held by its index; else undefined. Set only by the `moveTo…` methods. */
  attributeTree: Tree | undefined;
  /** The focus attribute's index in `attributeTree`, or NO_NODE. Set only by the `moveTo…` methods. */
  attribute: number;
  /** The context position, read only when there is a context item. Set only by `moveToItemAt` and `moveToNodeAt`. */
  position: number;
  /** The context size, read only when there is a context item. Set only by `moveToItemAt` and `moveToNodeAt`. */
  size: number;
  /** Variable values by slot; bindings write their slots as they run. */
  readonly variables: XdmValue[];
  readonly environment: Environment;

  constructor(
    item: XdmItem | undefined,
    position: number,
    size: number,
    variables: XdmValue[],
    environment: Environment
  ) {
    this.#item = item;
    this.tree = undefined;
    this.node = NO_NODE;
    this.attributeTree = undefined;
    this.attribute = NO_NODE;
    if (item !== undefined && isNode(item)) this.#setNodeIndex(item);
    this.position = position;
    this.size = size;
    this.variables = variables;
    this.environment = environment;
  }

  /** The context item, or undefined when there is none; a focus held by index makes its node here. */
  get item(): XdmItem | undefined {
    const item = this.#item;
    if (item !== undefined) return item;
    if (this.tree !== undefined) this.#item = XdmNode.of(this.tree, this.node);
    else if (this.attributeTree !== undefined) this.#item = new XdmNode(this.attributeTree, ATTRIBUTE, this.attribute);
    return this.#item;
  }

  /** The same context with another focus. */
  withFocus(item: XdmItem, position: number, size: number): DynamicContext {
    return new DynamicContext(item, position, size, this.variables, this.environment);
  }

  /** The same context with the item at an index of a value as the focus. */
  focusOn(items: XdmValue, index: number): DynamicContext {
    return this.withFocus(items.at(index) as XdmItem, index + 1, items.length);
  }

  /** The same context with no focus, as a template with `use="absent"` runs in. */
  withoutFocus(): DynamicContext {
    return new DynamicContext(undefined, 0, 0, this.variables, this.environment);
  }

  /** A context of its own, with no focus yet, for a loop to move from item to item with `moveToNode` and `moveToItem`. */
  newFrame(): DynamicContext {
    return new DynamicContext(undefined, 1, 1, this.variables, this.environment);
  }

  /** A context of its own with the focus as it is now, for what outlives the focus's turn in a loop, as a function item does. */
  copy(): DynamicContext {
    const copy = new DynamicContext(this.#item, this.position, this.size, this.variables, this.environment);
    copy.tree = this.tree;
    copy.node = this.node;
    copy.attributeTree = this.attributeTree;
    copy.attribute = this.attribute;
    return copy;
  }

  /** Moves the focus to a node of a tree by its index, as the only item. */
  moveToNode(tree: Tree, node: number): void {
    this.#item = undefined;
    this.tree = tree;
    this.node = node;
    this.attributeTree = undefined;
  }

  /** Moves the focus to a node of a tree by its index, at a position among a number of items. */
  moveToNodeAt(tree: Tree, node: number, position: number, size: number): void {
    this.moveToNode(tree, node);
    this.position = position;
    this.size = size;
  }

  /** Moves the focus to an attribute of a tree by its index, as the only item. */
  moveToAttribute(tree: Tree, attribute: number): void {
    this.#item = undefined;
    this.tree = undefined;
    this.node = NO_NODE;
    this.attributeTree = tree;
    this.attribute = attribute;
  }

  /** Moves the focus to an item, as the only item; a tree node or an attribute is also held by its index. */
  moveToItem(item: XdmItem): void {
    this.#item = item;
    this.tree = undefined;
    this.node = NO_NODE;
    this.attributeTree = undefined;
    if (isNode(item)) this.#setNodeIndex(item);
  }

  /** Moves the focus to an item at a position among a number of items; a tree node or an attribute is also held by its index. */
  moveToItemAt(item: XdmItem, position: number, size: number): void {
    this.moveToItem(item);
    this.position = position;
    this.size = size;
  }

  /** Moves the focus to a value's item at an index from 0, among `size` items; a node sequence's by its index, no node made. */
  moveToItemIn(items: XdmValue, index: number, size: number): void {
    if (items instanceof NodeSequence) this.moveToNodeAt(items.tree, items.indexes[index] as number, index + 1, size);
    else this.moveToItemAt(items.at(index) as XdmItem, index + 1, size);
  }

  /** Holds a node of the focus by its index too: a tree node in `tree`, an attribute in `attributeTree`. */
  #setNodeIndex(node: XdmNode): void {
    if (hasNodeIndex(node)) {
      this.tree = node.tree;
      this.node = node.index;
    } else if (node.kind === ATTRIBUTE) {
      this.attributeTree = node.tree;
      this.attribute = node.index;
    }
  }

  /** The context item; raises XPDY0002 when there is none. */
  contextItem(): XdmItem {
    return this.item ?? dynamicError(XPathErrorCode.NO_CONTEXT_ITEM, 'There is no context item');
  }
}

/** What a function that reads no focus is given of the dynamic context: all of it but the focus and what moves it. */
export type CallContext = Pick<DynamicContext, 'variables' | 'environment' | 'withFocus' | 'focusOn'>;

/**
 * What an expression or a function reads of the focus, as bits. `READS_ROOT` is the root of the
 * context node's tree and nothing else of the item, as `/` reads: a value that reads no more is
 * the same for every node of one tree.
 */
export type FocusReads = number;

/** Reads nothing of the focus. */
export const READS_NOTHING = 0;
/** Reads the context item. */
export const READS_ITEM = 1;
/** Reads the context position. */
export const READS_POSITION = 2;
/** Reads the context size. */
export const READS_SIZE = 4;
/** Reads only the root of the context node's tree. */
export const READS_ROOT = 8;
/** Reads any of the focus. */
export const READS_FOCUS = READS_ITEM | READS_POSITION | READS_SIZE;
/** Reads the context position or size: the item's place among those its focus came from. */
export const READS_POSITION_OR_SIZE = READS_POSITION | READS_SIZE;
