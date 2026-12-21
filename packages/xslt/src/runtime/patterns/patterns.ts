import type { ExpandedName, XdmItem, XdmNode, XdmValue } from '@exemplarjs/xdm';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { createFrame } from '@/runtime/core';
import type { Transform } from '@/runtime/transform/transform';

/** The local variables of the instruction a pattern is written on, which its predicates can read; undefined elsewhere. */
export type LocalVariables = XdmValue[] | undefined;

/** Whether an item matches a pattern, or a part of one. */
export abstract class Matcher {
  abstract matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean;
}

/** Whether a part of a pattern gives a node from an origin, the node it is evaluated at. */
export interface OriginTest {
  reachesFrom(node: XdmNode, origin: XdmNode, transform: Transform, variables: LocalVariables): boolean;
}

/** The kind of item a rule's pattern can match, for a router: a node kind, any node, or any item. */
export const ANY_NODE_KIND = 0;
export const ANY_ITEM_KIND = -1;
/** Any node but an attribute or namespace node. */
export const TREE_NODE_KIND = -2;

/** Whether two names are the same namespace and local name. */
export function isSameName(first: ExpandedName, second: ExpandedName | undefined): boolean {
  return second !== undefined && first.localName === second.localName && first.namespaceURI === second.namespaceURI;
}

/** The node kind and element name a pattern can match, which rule most nodes out cheaply. */
export interface PatternTarget {
  /** The node kind it matches, ANY_NODE_KIND, ANY_ITEM_KIND or TREE_NODE_KIND. */
  readonly kind: number;
  /** The element name it matches, when it names one. */
  readonly name: ExpandedName | undefined;
}

/**
 * What of a pattern depends on the routing key alone: an element's name and at most one of its
 * attributes. Every element with that name and attribute value passes it or fails it alike, so a
 * router asks it once for each value.
 */
export interface KeyCondition {
  /** The attribute it reads, or undefined when it reads the element's name alone. */
  readonly attribute: ExpandedName | undefined;
  readonly matcher: Matcher;
  /** Whether it is the whole pattern, so that an element that passes it matches. */
  readonly isWholePattern: boolean;
  /** Whether its answer depends on the element's name, so that elements of other names may answer otherwise. */
  readonly readsName: boolean;
}

/** What a pattern with no key condition has. */
export const NO_KEY_CONDITIONS: readonly KeyCondition[] = [];

/** One alternative of a pattern: what matches it, with what a router can tell of it from a node's kind, name and one attribute. */
export interface RoutedPattern extends PatternTarget {
  readonly matcher: Matcher;
  /** One for each attribute its last step's predicates test, or one for the name alone; a router asks the one for its own attribute. */
  readonly keyConditions: readonly KeyCondition[];
}

/**
 * What makes the focus a pattern's expressions are evaluated with: an item alone, with the
 * variables in scope, in the run's function call, where output is temporary.
 */
export class PatternFocus {
  /** Whether the pattern is written on an instruction, whose local variables its predicates can read. */
  readonly readsLocalVariables: boolean;
  /** How many slots a frame of its own needs, set once the pattern's expressions are compiled. */
  frameSize = 0;

  constructor(readsLocalVariables: boolean) {
    this.readsLocalVariables = readsLocalVariables;
  }

  /** The focus on an item, with the local variables of the instruction the pattern is written on, or a frame of its own. */
  on(item: XdmItem, transform: Transform, variables: LocalVariables): DynamicContext {
    const frame = this.readsLocalVariables ? (variables as XdmValue[]) : createFrame(this.frameSize);
    return transform.functionCall.context(item, 1, 1, frame);
  }
}
