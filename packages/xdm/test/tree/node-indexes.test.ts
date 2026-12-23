import { at, parse } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { NO_NODE, type XdmNode, XdmAtomicValue, XdmValue, XS } from '@/index';
import { NodeSequence } from '@/internal';
import {
  ChildCounts,
  filterIndexes,
  hasNodeIndex,
  inIndexOrder,
  mergeIndexes,
  onlyNodeIndex,
  orderedIndexesOf,
  outermostIndexes,
  sharedTree,
} from '@/tree/node-indexes';

// 0 document, 1 a, 2 b, 3 c, 4 d, 5 e
const document = parse('<a x="1"><b><c/></b><d/><e/></a>');
const a = at(document, 0);
const [b, d] = a.children() as [XdmNode, XdmNode];
const [x] = a.attributes() as [XdmNode];

describe('node indexes', () => {
  it('say which nodes have an index in the node arrays: all but attributes and namespace nodes', () => {
    expect([a, x, a.namespaceNodes()[0] as XdmNode].map((node) => hasNodeIndex(node))).toEqual([true, false, false]);
  });

  it('find the one tree a value is tree nodes of', () => {
    expect(sharedTree(XdmValue.of(a, b))).toBe(document.tree);
    const other = parse('<z/>');
    expect([sharedTree(XdmValue.of()), sharedTree(XdmValue.of(a, x)), sharedTree(XdmValue.of(a, other))]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    const string = new XdmAtomicValue(XS.string, 'a');
    expect(sharedTree(XdmValue.of(string))).toBeUndefined();
    expect(sharedTree(XdmValue.of(a, string))).toBeUndefined();
  });

  it('give the indexes of nodes in document order, and of the only one', () => {
    expect(orderedIndexesOf(XdmValue.of(d, b, d))).toEqual([2, 4]);
    // A node sequence in order gives its own indexes, with no node made.
    const nodes = new NodeSequence(document.tree, [2, 4]);
    expect(orderedIndexesOf(nodes)).toBe(nodes.indexes);
    expect(sharedTree(nodes)).toBe(document.tree);
    expect([onlyNodeIndex(XdmValue.of(d)), onlyNodeIndex(XdmValue.of()), onlyNodeIndex(XdmValue.of(b, d))]).toEqual([
      4,
      NO_NODE,
      NO_NODE,
    ]);
  });

  it('put indexes in document order without duplicates, giving a list already so as it is', () => {
    const ordered = [1, 2, 4];
    expect(inIndexOrder(ordered)).toBe(ordered);
    expect(inIndexOrder([4, 2, 4, 1])).toEqual([1, 2, 4]);
  });

  it('merge sorted indexes without duplicates', () => {
    expect(mergeIndexes([1, 3, 5], [2, 3, 6])).toEqual([1, 2, 3, 5, 6]);
    const indexes = [2, 4];
    expect(mergeIndexes([], indexes)).toBe(indexes);
    expect(mergeIndexes(indexes, [])).toBe(indexes);
  });

  it('filter sorted indexes by whether another sorted list contains them', () => {
    expect(filterIndexes([1, 3, 5, 7], [3, 4, 7], 'intersect')).toEqual([3, 7]);
    expect(filterIndexes([1, 3, 5, 7], [3, 4, 7], 'except')).toEqual([1, 5]);
    expect(filterIndexes([1, 2], [5, 6], 'except')).toEqual([1, 2]);
  });

  it('keep the outermost of indexes in document order', () => {
    expect(outermostIndexes(document.tree, [1, 2, 3, 4])).toEqual([1]);
    expect(outermostIndexes(document.tree, [2, 3, 4, 5])).toEqual([2, 4, 5]);
  });

  it("count each node of a walk in document order among its parent's children", () => {
    const counts = new ChildCounts();
    expect([2, 3, 4, 5].map((node) => counts.countChild(document.tree, node))).toEqual([1, 1, 2, 3]);
  });
});
