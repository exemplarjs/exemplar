import { describe, expect, it } from 'vitest';
import { ANY_NAME, Axis, axisIterator, NodeKind, type XdmNode, XdmValue } from '@exemplarjs/xdm';
import { NodeSequence } from '@exemplarjs/xdm/internal';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { allItems, countItems } from '@/runtime/item-streams';
import {
  AttributeStream,
  AxisStream,
  FilteredStream,
  NamedAttributeStream,
  indexListStream,
  streamOf,
} from '@/runtime/node-streams';
import { parse } from '../helpers/evaluate.ts';

const document = parse('<r a="1" b="2"><x c="3"/><y/><x d="4"/></r>');
const tree = document.tree;
const ELEMENTS = { kind: NodeKind.ELEMENT, name: ANY_NAME };
const ATTRIBUTES = { kind: NodeKind.ATTRIBUTE, name: ANY_NAME };
const names = (nodes: Iterable<unknown>) => Array.from(nodes, (node) => (node as XdmNode).nodeName?.localName);

describe('axis streams', () => {
  it('make the nodes an axis gives as they are read, and count the rest without making them', () => {
    const stream = new AxisStream(tree, axisIterator(tree, 0, Axis.DESCENDANT, ELEMENTS));
    expect(names([stream.next()])).toEqual(['r']);
    expect(stream.count()).toBe(3);
  });
});

describe('streams of tree nodes', () => {
  it('move a frame to their nodes by index, give their strings from the tree, and move past a node without making it', () => {
    const frame = new DynamicContext(undefined, 1, 1, [], {} as Environment);
    const axis = new AxisStream(tree, axisIterator(tree, 0, Axis.DESCENDANT, ELEMENTS));
    expect([axis.advanceFocus(frame), frame.node, axis.skip(), axis.nextStringValue()]).toEqual([true, 1, true, '']);
    const numbers = indexListStream(tree, [1, 2]);
    expect([numbers.advanceFocus(frame), frame.node, numbers.nextStringValue(), numbers.nextStringValue()]).toEqual([
      true,
      1,
      '',
      undefined,
    ]);
    expect(numbers.advanceFocus(frame)).toBe(false);
    const ended = new AxisStream(tree, axisIterator(tree, 2, Axis.CHILD, ELEMENTS));
    expect(ended.advanceFocus(frame)).toBe(false);
    const skipped = indexListStream(tree, [1]);
    expect([skipped.skip(), skipped.skip()]).toEqual([true, false]);
    expect(new AxisStream(tree, axisIterator(tree, 2, Axis.CHILD, ELEMENTS)).nextStringValue()).toBeUndefined();
  });
});

describe('number streams', () => {
  it('make the nodes of node indexes as they are read, and count the rest', () => {
    const stream = indexListStream(tree, [1, 2]);
    expect(names([stream.next()])).toEqual(['r']);
    expect([stream.count(), stream.next(), stream.count()]).toEqual([1, undefined, 0]);
  });

  it('give their remaining nodes as a sequence of indexes', () => {
    const indexes = [1, 2];
    expect((indexListStream(tree, indexes).remaining() as NodeSequence).indexes).toEqual(indexes);
    const stream = indexListStream(tree, [0, 1, 2]);
    stream.next();
    const rest = stream.remaining();
    expect([names(rest.toArray()), stream.next()]).toEqual([['r', 'x'], undefined]);
  });
});

describe('streams of values', () => {
  it('read a node sequence by its indexes and any other value by its items', () => {
    const nodes = streamOf(new NodeSequence(tree, [1, 2]));
    expect(nodes).toBeInstanceOf(AxisStream);
    expect(names(allItems(nodes))).toEqual(['r', 'x']);
    const items = XdmValue.of(document);
    expect(allItems(streamOf(items))).toBe(items);
  });
});

describe('attribute streams', () => {
  const all = [tree.firstAttribute(0), tree.firstAttribute(tree.end(0))];

  it('give the attributes of runs that pass a test, and count them, all or by the test', () => {
    const every = new AttributeStream(tree, all, ATTRIBUTES);
    expect(names(allItems(every))).toEqual(['a', 'b', 'c', 'd']);
    const named = { kind: NodeKind.ATTRIBUTE, name: tree.names.lookup('', 'c') };
    const onlyC = new AttributeStream(tree, all, named);
    expect(names(allItems(onlyC))).toEqual(['c']);
    expect(new AttributeStream(tree, all, named).count()).toBe(1);
    const stream = new AttributeStream(tree, [all[0] as number, 1, 2, 4], ATTRIBUTES);
    expect(names([stream.next()])).toEqual(['a']);
    expect(stream.count()).toBe(2);
  });

  it('keep the attributes whose names pass a test, and count them by it', () => {
    const isLocal = (expected: string) => (name: { localName: string }) => name.localName === expected;
    const onlyC = allItems(new NamedAttributeStream(tree, all, ATTRIBUTES, isLocal('c')));
    expect(names(onlyC)).toEqual(['c']);
    const counted = new NamedAttributeStream(tree, all, ATTRIBUTES, isLocal('c'));
    expect(countItems(counted)).toBe(1);
    const named = { kind: NodeKind.ATTRIBUTE, name: tree.names.lookup('', 'c') };
    const noneNamedD = new NamedAttributeStream(tree, all, named, isLocal('d'));
    expect(allItems(noneNamedD).toArray()).toEqual([]);
  });

  it('pass an attribute only where one of the runs passes a test', () => {
    const named = (local: string) => ({ kind: NodeKind.ATTRIBUTE, name: tree.names.lookup('', local) });
    expect(new AttributeStream(tree, all, named('c')).skip()).toBe(true);
    expect(new AttributeStream(tree, all, named('z')).skip()).toBe(false);
    expect(new AttributeStream(tree, [], ATTRIBUTES).skip()).toBe(false);
  });

  it('move a frame to their attributes by index', () => {
    const frame = new DynamicContext(undefined, 1, 1, [], {} as Environment);
    const stream = new AttributeStream(tree, all, ATTRIBUTES);
    expect([stream.advanceFocus(frame), frame.attribute, frame.attributeTree === tree]).toEqual([true, 0, true]);
    expect((frame.item as XdmNode).nodeName?.localName).toBe('a');
    expect(new AttributeStream(tree, [], ATTRIBUTES).advanceFocus(frame)).toBe(false);
  });

  it('give their strings from the tree, and move past an attribute without making it', () => {
    const stream = new AttributeStream(tree, all, ATTRIBUTES);
    expect([stream.nextStringValue(), stream.skip(), stream.nextStringValue(), stream.skip(), stream.skip()]).toEqual([
      '1',
      true,
      '3',
      true,
      false,
    ]);
    expect(new AttributeStream(tree, [], ATTRIBUTES).nextStringValue()).toBeUndefined();
  });

  it('read the attributes of each element an iterator gives, as far as they are asked for', () => {
    const elements = () => axisIterator(tree, 0, Axis.DESCENDANT, ELEMENTS);
    const every = new AttributeStream(tree, elements(), ATTRIBUTES);
    expect(names(allItems(every))).toEqual(['a', 'b', 'c', 'd']);
    const named = { kind: NodeKind.ATTRIBUTE, name: tree.names.lookup('', 'c') };
    expect(new AttributeStream(tree, elements(), named).count()).toBe(1);
    const strings = new AttributeStream(tree, elements(), ATTRIBUTES);
    expect([strings.nextStringValue(), strings.skip(), strings.nextStringValue(), strings.count()]).toEqual([
      '1',
      true,
      '3',
      1,
    ]);
    const none = new AttributeStream(tree, axisIterator(tree, 2, Axis.CHILD, ELEMENTS), ATTRIBUTES);
    expect([none.next(), none.nextStringValue(), none.skip()]).toEqual([undefined, undefined, false]);
  });

  it('compare names by code, by expanded name where prefixes share one, and pass none of another kind', () => {
    const shared = parse('<r xmlns:a="urn:u" xmlns:b="urn:u"><x a:k="1"/><x b:k="2" c="3"/></r>').tree;
    const runs = [shared.firstAttribute(2), shared.attributeLimit(3)];
    const k = { kind: NodeKind.ATTRIBUTE, name: shared.names.lookup('urn:u', 'k') };
    const both = new AttributeStream(shared, runs, k);
    expect(names(allItems(both))).toEqual(['k', 'k']);
    expect(new AttributeStream(shared, runs, k).count()).toBe(2);
    const byName = new NamedAttributeStream(shared, runs, k, () => true);
    expect(names(allItems(byName))).toEqual(['k', 'k']);
    expect(new AttributeStream(shared, runs, k).skip()).toBe(true);
    const onlyC = [shared.firstAttribute(3) + 1, shared.attributeLimit(3)];
    expect(new AttributeStream(shared, onlyC, k).skip()).toBe(false);
    expect(new AttributeStream(shared, runs, ELEMENTS).skip()).toBe(false);
    expect(new AttributeStream(shared, runs, ELEMENTS).count()).toBe(0);
  });

  it('give nothing for no runs', () => {
    expect([
      new AttributeStream(tree, [], ATTRIBUTES).next(),
      new AttributeStream(tree, [], ATTRIBUTES).count(),
      new NamedAttributeStream(tree, [], ATTRIBUTES, () => true).next(),
    ]).toEqual([undefined, 0, undefined]);
  });
});

describe('filtered streams', () => {
  it('give the items that pass a test', () => {
    const elements = new AxisStream(tree, axisIterator(tree, 0, Axis.DESCENDANT, ELEMENTS));
    const xs = new FilteredStream(elements, (item) => (item as XdmNode).nodeName?.localName === 'x');
    expect(names(allItems(xs))).toEqual(['x', 'x']);
  });
});
