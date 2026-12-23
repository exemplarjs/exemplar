import { label, labels, parse, treeOf } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import {
  EMPTY_SEQUENCE,
  InvalidArgumentError,
  XdmArray,
  XdmAtomicValue,
  type XdmItem,
  XdmMap,
  XdmNode,
  XdmValue,
} from '@/index';
import {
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
} from '@/internal';

const one = XdmAtomicValue.integer(1n);
const two = XdmAtomicValue.integer(2n);
const three = XdmAtomicValue.integer(3n);
/** A tree whose nodes in document order are the document, r, a, the text node and b. */
const tree = treeOf('<r><a/>text<b/></r>');

/** The integers a sequence of integer values holds. */
function integers(value: XdmValue): bigint[] {
  return [...value].map((item) => (item as XdmAtomicValue).value as bigint);
}

describe('XdmValue', () => {
  it('makes the empty sequence, one item or several from of()', () => {
    expect(XdmValue.of()).toBe(EMPTY_SEQUENCE);
    expect(XdmValue.of(one)).toBeInstanceOf(SingletonSequence);
    expect(integers(XdmValue.of(one, two, three))).toEqual([1n, 2n, 3n]);
  });

  it('copies what from() is given, and keeps an XdmValue as it is', () => {
    const items = [one, two];
    const value = XdmValue.from(items);
    items.push(three);
    expect(integers(value)).toEqual([1n, 2n]);
    expect(XdmValue.from(value)).toBe(value);
    expect(XdmValue.from(new Set([three]))).toBeInstanceOf(SingletonSequence);
  });

  it('refuses an item on its own, which it would lose, as a value of a map or a member of an array', () => {
    const item = one as unknown as Iterable<XdmItem>;
    for (const make of [() => XdmValue.from(item), () => XdmArray.of([item]), () => XdmMap.of([[two, item]])])
      expect(make).toThrow(new InvalidArgumentError('A sequence is made from an iterable of items, such as [item]'));
  });

  it('reads items by index from the start or, when negative, from the end', () => {
    const value = XdmValue.of(one, two, three);
    expect(value.length).toBe(3);
    expect(value.at(0)).toBe(one);
    expect(value.at(-1)).toBe(three);
    expect(value.at(3)).toBeUndefined();
    expect(value.at(-4)).toBeUndefined();
  });

  it('reads a single item by index as an array of one would', () => {
    const value = XdmValue.of(two);
    expect([value.length, value.at(0), value.at(-1), value.at(1)]).toEqual([1, two, two, undefined]);
    expect([value.at(0.5), value.at(-0.5), value.at(-1.5), value.at(-2)]).toEqual([two, two, two, undefined]);
    expect([...value]).toEqual([two]);
  });

  it('tells whether it is empty', () => {
    expect([EMPTY_SEQUENCE.isEmpty(), XdmValue.of(one).isEmpty()]).toEqual([true, false]);
    expect([...EMPTY_SEQUENCE]).toEqual([]);
  });

  it('gives its items as a new array each time', () => {
    const value = XdmValue.of(one, two);
    const array = value.toArray();
    array.push(three);
    expect(integers(value)).toEqual([1n, 2n]);
    expect(value.toArray()).not.toBe(value.toArray());
  });
});

describe('sequenceOf and itemsOf', () => {
  it('chooses the form by the number of items, taking the array as it is', () => {
    const items = [one, two];
    expect(sequenceOf([])).toBe(EMPTY_SEQUENCE);
    expect(sequenceOf([one])).toBeInstanceOf(SingletonSequence);
    expect(sequenceOf(items)).toBeInstanceOf(ArraySequence);
    expect(itemsOf(sequenceOf(items))).toBe(items);
  });

  it('gives the items of any form as an array', () => {
    expect(itemsOf(EMPTY_SEQUENCE)).toEqual([]);
    expect(itemsOf(XdmValue.of(one))).toEqual([one]);
  });
});

describe('NodeSequence', () => {
  const nodes = new NodeSequence(tree, [2, 3, 4]);

  it('makes each node as it is read', () => {
    expect(nodes.length).toBe(3);
    expect(label(nodes.at(0) as XdmNode)).toBe('element a');
    expect(label(nodes.at(-1) as XdmNode)).toBe('element b');
    expect(nodes.at(3)).toBeUndefined();
    expect(labels(nodes)).toEqual(['element a', 'text(text)', 'element b']);
    expect(nodes.toArray()).toHaveLength(3);
  });

  it('gives an iterator that is iterable itself', () => {
    expect(Array.from(nodes[Symbol.iterator](), label)).toEqual(['element a', 'text(text)', 'element b']);
    const single = XdmValue.of(one)[Symbol.iterator]();
    expect(integers(XdmValue.from(single))).toEqual([1n]);
  });

  it('makes a new node each time an item is read', () => {
    const first = nodes.at(0) as XdmNode;
    const second = nodes.at(0) as XdmNode;
    expect(first).not.toBe(second);
    expect(first.isSameNode(second)).toBe(true);
  });

  it('reads nodes of a parsed document', () => {
    const document = parse('<r><a/></r>');
    const value = new NodeSequence(document.tree, [document.index, document.index + 1]);
    expect((value.at(0) as XdmNode).isSameNode(document)).toBe(true);
  });
});

describe('nodeSequenceOf', () => {
  it('gives the empty sequence, one node, or a node sequence of the indexes', () => {
    expect(nodeSequenceOf(tree, [])).toBe(EMPTY_SEQUENCE);
    const single = nodeSequenceOf(tree, [2]);
    expect(single).toBeInstanceOf(SingletonSequence);
    expect(labels(single)).toEqual(['element a']);
    const several = nodeSequenceOf(tree, [2, 3, 4]);
    expect(several).toBeInstanceOf(NodeSequence);
    expect(labels(several)).toEqual(['element a', 'text(text)', 'element b']);
  });
});

describe('reversed', () => {
  it('reverses a node sequence by its indexes, and any other sequence by its items', () => {
    const indexes = [2, 3, 4];
    const backwards = reversed(new NodeSequence(tree, indexes));
    expect(backwards).toBeInstanceOf(NodeSequence);
    expect(labels(backwards as XdmValue<XdmNode>)).toEqual(['element b', 'text(text)', 'element a']);
    expect(indexes).toEqual([2, 3, 4]);
    const items = XdmValue.of(one, two, three);
    expect(integers(reversed(items))).toEqual([3n, 2n, 1n]);
    expect(reversed(XdmValue.of(one))).toBeInstanceOf(SingletonSequence);
  });
});

describe('sliced', () => {
  it('slices a node sequence by its indexes, and any other sequence by its items', () => {
    const nodes = new NodeSequence(tree, [2, 3, 4]);
    const rest = sliced(nodes, 1);
    expect(rest).toBeInstanceOf(NodeSequence);
    expect(labels(rest)).toEqual(['text(text)', 'element b']);
    expect(labels(sliced(nodes, 0, 1))).toEqual(['element a']);
    expect(sliced(nodes, 1, 1)).toBe(EMPTY_SEQUENCE);
    const items = XdmValue.of(one, two, three);
    expect(integers(sliced(items, 1, -1))).toEqual([2n]);
  });
});

describe('concatenated', () => {
  it('gives the items of several sequences in order, and one sequence as it is', () => {
    const several = concatenated([XdmValue.of(one, two), EMPTY_SEQUENCE, XdmValue.of(three)]);
    expect(integers(several)).toEqual([1n, 2n, 3n]);
    const only = XdmValue.of(one, two);
    expect(concatenated([only])).toBe(only);
    expect(concatenated([])).toBe(EMPTY_SEQUENCE);
  });
});

describe('removedAt', () => {
  it("removes a node sequence's item by its indexes, and any other sequence's by its items", () => {
    const rest = removedAt(new NodeSequence(tree, [2, 3, 4]), 1);
    expect(rest).toBeInstanceOf(NodeSequence);
    expect(labels(rest)).toEqual(['element a', 'element b']);
    const items = XdmValue.of(one, two, three);
    expect(integers(removedAt(items, 0))).toEqual([2n, 3n]);
  });
});

describe('appendItems', () => {
  it('adds the items of a sequence to the end of a list', () => {
    const items: XdmAtomicValue[] = [one];
    appendItems(items, XdmValue.of(two, three));
    expect(items).toEqual([one, two, three]);
  });
});
