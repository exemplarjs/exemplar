import { describe, expect, it } from 'vitest';
import { NodeKind, type Tree } from '@exemplarjs/xdm';
import { countSiblings, positionAmongSiblings, SiblingMemo } from '@/runtime/patterns/sibling-positions';
import { documentElement } from '../../helpers/transform.ts';

/** The tree of a document and the indexes of the children of its outermost element. */
function childrenOf(xml: string): { tree: Tree; children: number[] } {
  const element = documentElement(xml);
  return { tree: element.tree, children: element.children().map((child) => child.index) };
}

/** A test that counts element siblings, and how often it was called. */
function createElementTest(tree: Tree): { isCounted: (sibling: number) => boolean; callCount: () => number } {
  let calls = 0;
  const isCounted = (sibling: number): boolean => {
    calls++;
    return tree.kinds[sibling] === NodeKind.ELEMENT;
  };
  return { isCounted, callCount: () => calls };
}

/** Three elements with text between them. */
const MIXED = '<r><a/>t<b/>u<c/></r>';

describe('positionAmongSiblings', () => {
  it('gives the position among the counted siblings, the node itself one of them', () => {
    const { tree, children } = childrenOf(MIXED);
    const { isCounted } = createElementTest(tree);
    expect(
      children
        .filter((child) => isCounted(child))
        .map((child) => positionAmongSiblings(tree, child, isCounted, undefined))
    ).toEqual([1, 2, 3]);
  });

  it('goes on from the sibling a memo last counted, and gives the same node its position again without counting', () => {
    const { tree, children } = childrenOf(MIXED);
    const [first, , second, , third] = children as [number, number, number, number, number];
    const { isCounted, callCount } = createElementTest(tree);
    const withoutMemo = createElementTest(tree);
    const memo = new SiblingMemo();
    expect([first, second, third].map((node) => positionAmongSiblings(tree, node, isCounted, memo))).toEqual([1, 2, 3]);
    for (const node of [first, second, third]) positionAmongSiblings(tree, node, withoutMemo.isCounted, undefined);
    expect(callCount()).toBeLessThan(withoutMemo.callCount());
    const callsBefore = callCount();
    expect(positionAmongSiblings(tree, third, isCounted, memo)).toBe(3);
    expect(callCount()).toBe(callsBefore);
  });

  it('counts back to the first sibling for a node before the one a memo last counted', () => {
    const { tree, children } = childrenOf(MIXED);
    const first = children[0] as number;
    const third = children[4] as number;
    const { isCounted } = createElementTest(tree);
    const memo = new SiblingMemo();
    expect(positionAmongSiblings(tree, third, isCounted, memo)).toBe(3);
    expect(positionAmongSiblings(tree, first, isCounted, memo)).toBe(1);
  });

  it('forgets what a memo counted in another tree', () => {
    const memo = new SiblingMemo();
    const one = childrenOf(MIXED);
    const { isCounted } = createElementTest(one.tree);
    positionAmongSiblings(one.tree, one.children[4] as number, isCounted, memo);
    const other = childrenOf('<r><a/><b/><c/><d/><e/></r>');
    expect(positionAmongSiblings(other.tree, other.children[4] as number, () => true, memo)).toBe(5);
  });
});

describe('countSiblings', () => {
  it('counts the siblings after the node on from its position, once for each parent while a memo holds the count', () => {
    const { tree, children } = childrenOf(MIXED);
    const [first, , second] = children as [number, number, number];
    const { isCounted, callCount } = createElementTest(tree);
    const memo = new SiblingMemo();
    expect(countSiblings(tree, first, 1, isCounted, memo)).toBe(3);
    const callsAfterFirst = callCount();
    expect(countSiblings(tree, second, 2, isCounted, memo)).toBe(3);
    expect(callCount()).toBe(callsAfterFirst);
  });

  it('counts again on each call without a memo', () => {
    const { tree, children } = childrenOf(MIXED);
    const { isCounted, callCount } = createElementTest(tree);
    expect(countSiblings(tree, children[2] as number, 2, isCounted, undefined)).toBe(3);
    const callsAfterFirst = callCount();
    expect(countSiblings(tree, children[2] as number, 2, isCounted, undefined)).toBe(3);
    expect(callCount()).toBe(2 * callsAfterFirst);
  });
});
