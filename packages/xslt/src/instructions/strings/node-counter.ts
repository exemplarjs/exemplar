import { isNode, NodeKind, type Tree, XdmNode } from '@exemplarjs/xdm';
import { lowerBound } from '@exemplarjs/xdm/internal';
import type { DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { computeIfAbsent } from '@/runtime/core';
import { findNamedElements } from '@/runtime/patterns/pattern-router';
import type { LocalVariables, Matcher, PatternTarget } from '@/runtime/patterns/patterns';
import { positionAmongSiblings, SiblingMemo } from '@/runtime/patterns/sibling-positions';
import { type Transform, transformOf } from '@/runtime/transform/transform';
import { singleNodeOf } from '../helpers.ts';

const { ATTRIBUTE, ELEMENT, NAMESPACE } = NodeKind;

/** How `xsl:number` counts: the nearest matching ancestor's position, each matching ancestor's position, or every matching node before. */
export type NumberLevel = 'single' | 'multiple' | 'any';

/** Where the last count of every node before one stopped, for `level="any"`: the tree and node, and the count there. */
interface CountMemo {
  tree: Tree | undefined;
  lastIndex: number;
  count: number;
  /** The elements the patterns can match in the tree, in document order; undefined when every node has to be asked. */
  elements: Int32Array | undefined;
}

/** A memo of no count yet. */
function createCountMemo(): CountMemo {
  return { tree: undefined, lastIndex: -1, count: 0, elements: undefined };
}

/** A `count` or `from` pattern compiled: what matches it, and what each of its alternatives can match. */
export interface CountingPattern {
  readonly matcher: Matcher;
  readonly patterns: readonly PatternTarget[];
}

/**
 * What `xsl:number` without `value` counts: the node it numbers, `select` or the context item, and the nodes it
 * counts at its level by its `count` and `from` patterns. Each count goes on from where the last one in the run
 * stopped, unless the patterns read a variable and so may count other nodes at the next call.
 */
export class NodeCounter {
  /** What gives the node to number, or undefined for the context item. */
  readonly select: Expression | undefined;
  readonly level: NumberLevel;
  /** The nodes counted; undefined for those of the same kind and name as the node being numbered. */
  readonly countPattern: Matcher | undefined;
  readonly fromPattern: Matcher | undefined;
  /** What each alternative of the count pattern and of the from pattern can match; undefined for a pattern not given. */
  readonly countTargets: readonly PatternTarget[] | undefined;
  readonly fromTargets: readonly PatternTarget[] | undefined;
  /** Whether the patterns match the same nodes on every call: they read no variable, whose value may differ between calls. */
  readonly isInvariant: boolean;

  constructor(
    select: Expression | undefined,
    level: NumberLevel,
    count: CountingPattern | undefined,
    from: CountingPattern | undefined,
    isInvariant: boolean
  ) {
    this.select = select;
    this.level = level;
    this.countPattern = count?.matcher;
    this.fromPattern = from?.matcher;
    this.countTargets = count?.patterns;
    this.fromTargets = from?.patterns;
    this.isInvariant = isInvariant;
  }

  /** The numbers of the node to number; XTTE1000 for a `select` that gives no single node, XTTE0990 for no node. */
  count(context: DynamicContext): number[] {
    const { select } = this;
    const node =
      select === undefined
        ? context.item
        : singleNodeOf(select.evaluate(context), 'XTTE1000', 'The select attribute of xsl:number must give one node');
    if (node === undefined || !isNode(node)) return dynamicError('XTTE0990', 'xsl:number needs a node to number');
    const transform = transformOf(context);
    return this.numbersOf(node, transform, context.variables);
  }

  /** The numbers a node has at the counter's level. */
  numbersOf(numbered: XdmNode, transform: Transform, variables: LocalVariables): number[] {
    if (this.level === 'any') {
      const count = this.countBefore(numbered, transform, variables);
      return count === 0 ? [] : [count];
    }
    const counted = this.findCountedAncestors(numbered, transform, variables);
    return this.positionsOf(this.level === 'single' ? counted.slice(-1) : counted, numbered, transform, variables);
  }

  /** Whether a node is counted when numbering another: by the count pattern, or by having the same kind and name. */
  isCounted(node: XdmNode, numbered: XdmNode, transform: Transform, variables: LocalVariables): boolean {
    if (this.countPattern !== undefined) return this.countPattern.matches(node, transform, variables);
    if (node.kind !== numbered.kind) return false;
    return node.hasName(numbered.localName, numbered.namespaceURI);
  }

  /**
   * What the last count in a run left for the next to go on from, made empty the first time: one memo for a count
   * pattern, or one for each kind and name counted without.
   */
  memoFor<Memo>(numbered: XdmNode, transform: Transform, createMemo: () => Memo): Memo {
    const memos = transform.computeIfAbsent(this, () => new Map<string, Memo>());
    const countedKey =
      this.countPattern === undefined ? `${numbered.kind} ${numbered.namespaceURI} ${numbered.localName}` : '';
    return computeIfAbsent(memos, countedKey, createMemo);
  }

  /**
   * The positions of counted nodes among their siblings that are counted, each from 1; an attribute or
   * namespace node has no siblings.
   */
  positionsOf(nodes: readonly XdmNode[], numbered: XdmNode, transform: Transform, variables: LocalVariables): number[] {
    const memo = this.isInvariant ? this.memoFor(numbered, transform, () => new SiblingMemo()) : undefined;
    return nodes.map((node) => {
      if (node.kind === ATTRIBUTE || node.kind === NAMESPACE) return 1;
      const { tree } = node;
      const isSiblingCounted = (sibling: number): boolean =>
        this.isCounted(XdmNode.of(tree, sibling), numbered, transform, variables);
      return positionAmongSiblings(tree, node.index, isSiblingCounted, memo);
    });
  }

  /** The counted ancestors of a node and itself, outermost first, inside the nearest one the from pattern matches. */
  findCountedAncestors(numbered: XdmNode, transform: Transform, variables: LocalVariables): XdmNode[] {
    const counted: XdmNode[] = [];
    for (let node: XdmNode | null = numbered; node !== null; node = node.parent) {
      // The node the from pattern matches is itself counted, when the count pattern matches it too.
      if (this.isCounted(node, numbered, transform, variables)) counted.unshift(node);
      if (this.fromPattern?.matches(node, transform, variables) === true) break;
    }
    return counted;
  }

  /**
   * The elements the patterns can count or start again from when numbering a node, in document order, when
   * every alternative names its element; undefined when one can match another node, so that every node is asked.
   */
  candidateElementsFor(numbered: XdmNode): Int32Array | undefined {
    // Without a count pattern, the nodes of the numbered node's own kind and name are counted.
    const sameNameTargets = numbered.kind === ELEMENT ? [{ kind: ELEMENT, name: numbered }] : undefined;
    const countTargets = this.countTargets ?? sameNameTargets;
    if (countTargets === undefined) return undefined;
    return findNamedElements([...countTargets, ...(this.fromTargets ?? [])], numbered.tree);
  }

  /** A count once a node is passed: it starts again where the from pattern matches the node, and is one more where the node is counted. */
  countAfter(count: number, node: XdmNode, numbered: XdmNode, transform: Transform, variables: LocalVariables): number {
    const priorCount = this.fromPattern?.matches(node, transform, variables) === true ? 0 : count;
    return this.isCounted(node, numbered, transform, variables) ? priorCount + 1 : priorCount;
  }

  /**
   * How many counted nodes come at or before a node in document order, since the last node the from pattern
   * matches; each count goes on from where the last one stopped.
   */
  countBefore(numbered: XdmNode, transform: Transform, variables: LocalVariables): number {
    const { tree } = numbered;
    // An attribute or namespace node comes after its element and everything before that.
    const isAttributeOrNamespace = numbered.kind === ATTRIBUTE || numbered.kind === NAMESPACE;
    const lastIndex = isAttributeOrNamespace ? (numbered.parent?.index ?? -1) : numbered.index;
    const memo = this.memoFor(numbered, transform, createCountMemo);
    const isSameTree = memo.tree === tree;
    const canResume = this.isInvariant && isSameTree && memo.lastIndex <= lastIndex;
    let count = canResume ? memo.count : 0;
    const firstIndex = canResume ? memo.lastIndex + 1 : 0;
    // Only the elements the patterns name are asked, where they name every node they can match.
    const elements = isSameTree ? memo.elements : this.candidateElementsFor(numbered);
    const end = elements === undefined ? lastIndex + 1 : lowerBound(elements, lastIndex + 1);
    for (let index = elements === undefined ? firstIndex : lowerBound(elements, firstIndex); index < end; index++) {
      const node = XdmNode.of(tree, elements === undefined ? index : (elements[index] as number));
      count = this.countAfter(count, node, numbered, transform, variables);
    }
    Object.assign(memo, { tree, lastIndex, count, elements });
    // An attribute or namespace node is asked itself, after everything before it.
    return isAttributeOrNamespace ? this.countAfter(count, numbered, numbered, transform, variables) : count;
  }
}
