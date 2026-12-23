import { parse } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import {
  attributeNameCode,
  attributePasses,
  ChildIterator,
  countAttributesMatching,
  nameCodeOf,
  passes,
} from '@/axes/axis';
import {
  ANY_KIND,
  ANY_NAME,
  Axis,
  axisIterator,
  NameWildcard,
  NO_NAME,
  NO_NODE,
  SEVERAL_CODES,
  type NodeIterator,
  NodeKind,
  nodesAfter,
  type NodeTest,
} from '@/index';

/** The node numbers an iterator gives. */
function numbers(iterator: NodeIterator): number[] {
  const found: number[] = [];
  for (let node = iterator.next(); node !== NO_NODE; node = iterator.next()) found.push(node);
  expect(iterator.next()).toBe(NO_NODE);
  return found;
}

// 0 document, 1 a, 2 b, 3 "one", 4 c, 5 d, 6 "two", 7 e, 8 <?p?>, 9 f
const tree = parse('<a><b>one</b><c><d>two</d><e/></c><?p x?><f/></a>').tree;

// A document large enough for name steps to read the elements collected by name: sections of paragraphs and notes,
// a processing instruction named as an element is, and the same local name in a namespace.
const sections = Array.from(
  { length: 30 },
  (_, n) => `<section><para>${n}</para><?para x?><note><para/><x:para xmlns:x="urn:x"/></note></section>`
).join('');
const book = parse(`<book>${sections}<para/></book>`).tree;

/** The nodes from `start` up to `limit` that pass a test, found by asking each. */
function passing(start: number, limit: number, test: { kind: number; name: number }): number[] {
  const found: number[] = [];
  for (let node = start; node < limit; node++) if (passes(book, node, test)) found.push(node);
  return found;
}

describe('name steps over a tree walked often', () => {
  const para = { kind: NodeKind.ELEMENT, name: book.names.lookup('', 'para') };
  const note = { kind: NodeKind.ELEMENT, name: book.names.lookup('', 'note') };
  const prefixed = { kind: NodeKind.ELEMENT, name: book.names.lookup('urn:x', 'para') };
  const absent = { kind: NodeKind.ELEMENT, name: book.names.lookup('', 'section') + 1000 };
  const thirdSection = numbers(axisIterator(book, 0, Axis.DESCENDANT, note))[2] as number;
  const origins = [0, 1, 2, thirdSection - 1, thirdSection, book.size - 2];

  it('gives the same elements once they are read from the list by name as when each node is asked', () => {
    // The first rounds walk the tree; later ones read the list, which the walks of the first have paid for.
    for (let round = 0; round < 6; round++) {
      for (const test of [para, note, prefixed, absent]) {
        for (const origin of origins) {
          const end = book.end(origin);
          expect(numbers(axisIterator(book, origin, Axis.DESCENDANT, test))).toEqual(passing(origin + 1, end, test));
          expect(numbers(axisIterator(book, origin, Axis.DESCENDANT_OR_SELF, test))).toEqual(
            passing(origin, end, test)
          );
          expect(numbers(axisIterator(book, origin, Axis.FOLLOWING, test))).toEqual(passing(end, book.size, test));
          expect(numbers(nodesAfter(book, origin, test))).toEqual(passing(origin + 1, book.size, test));
        }
      }
    }
  });

  it('collects the elements by name only once steps have walked the tree several times over', () => {
    const fresh = parse(`<book>${sections}</book>`).tree;
    const name = fresh.names.lookup('', 'para');
    expect(fresh.findElementsBetween(name, 0, fresh.size)).toBeUndefined();
    expect(fresh.findElementsBetween(name, 0, fresh.size * 2)).toBeUndefined();
    expect(fresh.findElementsBetween(name, 0, fresh.size)).toEqual(fresh.findElementsByName(name));
    // Once collected, a walk long enough to be worth a search is a view: here, everything from the second section on.
    const second = numbers(axisIterator(fresh, 1, Axis.CHILD))[1] as number;
    const within = fresh.findElementsBetween(name, second, fresh.size);
    const expected = fresh.findElementsByName(name).filter((node) => node >= second);
    expect([...(within as Int32Array)]).toEqual([...expected]);
    expect(fresh.findElementsBetween(name, second, second + 2)).toBeUndefined();
  });

  it('counts the elements left in a view without stepping through them', () => {
    for (let round = 0; round < 6; round++) numbers(axisIterator(book, 0, Axis.DESCENDANT, para));
    const paras = axisIterator(book, 0, Axis.DESCENDANT, para);
    const all = passing(1, book.size, para);
    expect(paras.next()).toBe(all[0]);
    expect(paras.count?.()).toBe(all.length - 1);
    expect(paras.next()).toBe(NO_NODE);
    // A walk knows no count until it has stepped through its nodes.
    expect(axisIterator(book, 0, Axis.DESCENDANT, { kind: NodeKind.TEXT, name: ANY_NAME }).count).toBeUndefined();
  });

  it('walks the tree for processing-instruction and any-kind tests of the name', () => {
    const instruction = { kind: NodeKind.PROCESSING_INSTRUCTION, name: para.name };
    const any = { kind: ANY_KIND, name: para.name };
    expect(numbers(axisIterator(book, 0, Axis.DESCENDANT, instruction))).toHaveLength(30);
    expect(numbers(axisIterator(book, 0, Axis.DESCENDANT, any))).toEqual(passing(1, book.size, any));
  });
});

describe('axisIterator', () => {
  it('walks the forward axes in document order', () => {
    expect(numbers(axisIterator(tree, 1, Axis.CHILD))).toEqual([2, 4, 8, 9]);
    expect(numbers(axisIterator(tree, 4, Axis.DESCENDANT))).toEqual([5, 6, 7]);
    expect(numbers(axisIterator(tree, 4, Axis.DESCENDANT_OR_SELF))).toEqual([4, 5, 6, 7]);
    expect(numbers(axisIterator(tree, 4, Axis.FOLLOWING_SIBLING))).toEqual([8, 9]);
    expect(numbers(axisIterator(tree, 5, Axis.FOLLOWING))).toEqual([7, 8, 9]);
    expect(numbers(axisIterator(tree, 4, Axis.SELF))).toEqual([4]);
    expect(numbers(axisIterator(tree, 4, Axis.PARENT))).toEqual([1]);
  });

  it('walks the reverse axes nearest first', () => {
    expect(numbers(axisIterator(tree, 6, Axis.ANCESTOR))).toEqual([5, 4, 1, 0]);
    expect(numbers(axisIterator(tree, 6, Axis.ANCESTOR_OR_SELF))).toEqual([6, 5, 4, 1, 0]);
    expect(numbers(axisIterator(tree, 8, Axis.PRECEDING_SIBLING))).toEqual([4, 2]);
    expect(numbers(axisIterator(tree, 7, Axis.PRECEDING))).toEqual([6, 5, 3, 2]);
  });

  it('gives nothing past the edges of the tree', () => {
    expect(numbers(axisIterator(tree, 0, Axis.PARENT))).toEqual([]);
    expect(numbers(axisIterator(tree, 0, Axis.FOLLOWING_SIBLING))).toEqual([]);
    expect(numbers(axisIterator(tree, 0, Axis.PRECEDING_SIBLING))).toEqual([]);
    expect(numbers(axisIterator(tree, 3, Axis.CHILD))).toEqual([]);
    expect(numbers(axisIterator(tree, 2, Axis.PRECEDING_SIBLING))).toEqual([]);
  });

  it('leaves the attribute and namespace axes to their own tables', () => {
    expect(numbers(axisIterator(tree, 1, Axis.ATTRIBUTE))).toEqual([]);
    expect(numbers(axisIterator(tree, 1, Axis.NAMESPACE))).toEqual([]);
  });

  it('keeps the nodes a test passes', () => {
    const elements = { kind: NodeKind.ELEMENT, name: ANY_NAME };
    const text = { kind: NodeKind.TEXT, name: ANY_NAME };
    const d = { kind: NodeKind.ELEMENT, name: tree.names.lookup('', 'd') };
    const p = { kind: NodeKind.PROCESSING_INSTRUCTION, name: tree.names.lookup('', 'p') };
    expect(numbers(axisIterator(tree, 0, Axis.DESCENDANT, elements))).toEqual([1, 2, 4, 5, 7, 9]);
    expect(numbers(axisIterator(tree, 0, Axis.DESCENDANT, text))).toEqual([3, 6]);
    expect(numbers(axisIterator(tree, 0, Axis.DESCENDANT, d))).toEqual([5]);
    expect(numbers(axisIterator(tree, 1, Axis.CHILD, p))).toEqual([8]);
    const b = { kind: ANY_KIND, name: tree.names.lookup('', 'b') };
    expect(numbers(axisIterator(tree, 0, Axis.DESCENDANT, b))).toEqual([2]);
    expect(numbers(axisIterator(tree, 0, Axis.DESCENDANT, { kind: NodeKind.ELEMENT, name: NO_NAME }))).toEqual([]);
    expect(numbers(axisIterator(tree, 8, Axis.PRECEDING_SIBLING, elements))).toEqual([4, 2]);
    expect(numbers(axisIterator(tree, 9, Axis.PRECEDING_SIBLING, p))).toEqual([8]);
    expect(numbers(axisIterator(tree, 6, Axis.ANCESTOR, d))).toEqual([5]);
    expect(numbers(axisIterator(tree, 9, Axis.PRECEDING, text))).toEqual([6, 3]);
    expect(numbers(axisIterator(tree, 9, Axis.PRECEDING, { kind: ANY_KIND, name: d.name }))).toEqual([5]);
  });
});

describe('axisIterator with names several prefixes share', () => {
  const prefixed = parse('<r xmlns:a="urn:x" xmlns:b="urn:x"><a:i/><b:i/><i/><?i?></r>').tree;

  it('compares expanded names', () => {
    const name = prefixed.names.lookup('urn:x', 'i');
    expect(numbers(axisIterator(prefixed, 1, Axis.CHILD, { kind: NodeKind.ELEMENT, name }))).toEqual([2, 3]);
    expect(numbers(axisIterator(prefixed, 1, Axis.CHILD, { kind: ANY_KIND, name }))).toEqual([2, 3]);
  });

  it('matches elements and processing instructions by a name with one code', () => {
    const name = prefixed.names.lookup('', 'i');
    expect(numbers(axisIterator(prefixed, 1, Axis.CHILD, { kind: ANY_KIND, name }))).toEqual([4, 5]);
  });
});

describe('nodesAfter', () => {
  it('gives the nodes after a node, its descendants first', () => {
    expect(numbers(nodesAfter(tree, 4))).toEqual([5, 6, 7, 8, 9]);
  });
});

describe('attributePasses', () => {
  const attributes = parse('<a x="1" y="2"/>').tree;

  it('passes attributes for the attribute kind or any kind, by name', () => {
    const x = attributes.names.lookup('', 'x');
    expect(attributePasses(attributes, 0, { kind: NodeKind.ATTRIBUTE, name: x })).toBe(true);
    expect(attributePasses(attributes, 1, { kind: NodeKind.ATTRIBUTE, name: x })).toBe(false);
    expect(attributePasses(attributes, 1, { kind: ANY_KIND, name: ANY_NAME })).toBe(true);
    expect(attributePasses(attributes, 0, { kind: NodeKind.ELEMENT, name: ANY_NAME })).toBe(false);
  });
});

describe('wildcards', () => {
  // 0 document, 1 r, 2 a:t, 3 t, 4 a:u, 5 <?t?>
  const wild = parse('<r xmlns:a="urn:a" a:x="1" x="2" y="3"><a:t/><t/><a:u/><?t?></r>').tree;
  const elements = (wildcard: NameWildcard) => ({ kind: NodeKind.ELEMENT, name: ANY_NAME, wildcard });

  it('keep the elements whose names match, on forward and reverse axes', () => {
    const t = elements(NameWildcard.withLocalName('t'));
    const a = elements(NameWildcard.inNamespace('urn:a'));
    expect(numbers(axisIterator(wild, 1, Axis.CHILD, t))).toEqual([2, 3]);
    expect(numbers(axisIterator(wild, 0, Axis.DESCENDANT, a))).toEqual([2, 4]);
    expect(numbers(axisIterator(wild, 4, Axis.PRECEDING_SIBLING, a))).toEqual([2]);
    expect(numbers(axisIterator(wild, 5, Axis.PRECEDING, t))).toEqual([3, 2]);
    expect(passes(wild, 5, { kind: ANY_KIND, name: ANY_NAME, wildcard: NameWildcard.withLocalName('t') })).toBe(true);
    expect(passes(wild, 0, { kind: ANY_KIND, name: ANY_NAME, wildcard: NameWildcard.withLocalName('t') })).toBe(false);
  });

  it('keep the attributes whose names match', () => {
    const x = { kind: NodeKind.ATTRIBUTE, name: ANY_NAME, wildcard: NameWildcard.withLocalName('x') };
    const none = { kind: NodeKind.ATTRIBUTE, name: ANY_NAME, wildcard: NameWildcard.inNamespace('') };
    expect([0, 1, 2].map((attribute) => attributePasses(wild, attribute, x))).toEqual([true, true, false]);
    expect([0, 1, 2].map((attribute) => attributePasses(wild, attribute, none))).toEqual([false, true, true]);
  });

  it('are compared one node at a time, not by one code', () => {
    const wildcard = NameWildcard.withLocalName('t');
    expect(nameCodeOf(wild, { kind: NodeKind.ELEMENT, name: ANY_NAME, wildcard })).toBe(SEVERAL_CODES);
    expect(attributeNameCode(wild, { kind: NodeKind.ATTRIBUTE, name: ANY_NAME, wildcard })).toBe(SEVERAL_CODES);
  });
});

describe('nameCodeOf and attributeNameCode', () => {
  const names = parse('<r xmlns:a="urn:x" xmlns:b="urn:x" x="1"><a:i/><b:i/><j/></r>').tree;

  it('give the one code of a name, ANY_NAME, NO_NAME, or SEVERAL_CODES for a name several codes share', () => {
    const j = names.names.lookup('', 'j');
    expect(nameCodeOf(names, { kind: NodeKind.ELEMENT, name: j })).toBe(names.names.singleCode(j));
    expect(nameCodeOf(names, { kind: NodeKind.ELEMENT, name: ANY_NAME })).toBe(ANY_NAME);
    expect(nameCodeOf(names, { kind: NodeKind.ELEMENT, name: NO_NAME })).toBe(NO_NAME);
    expect(nameCodeOf(names, { kind: NodeKind.ELEMENT, name: names.names.lookup('urn:x', 'i') })).toBe(SEVERAL_CODES);
  });

  it('give no attribute a test of another kind', () => {
    expect(attributeNameCode(names, { kind: NodeKind.ELEMENT, name: ANY_NAME })).toBe(NO_NAME);
    expect(attributeNameCode(names, { kind: ANY_KIND, name: ANY_NAME })).toBe(ANY_NAME);
  });
});

describe('countAttributesMatching', () => {
  // Attributes 0 a:x, 1 y, 2 b:x: a name two codes share, and a name with one.
  const runs = parse('<r xmlns:a="urn:x" xmlns:b="urn:x"><s a:x="1" y="3"/><s b:x="2"/></r>').tree;
  const x = { kind: NodeKind.ATTRIBUTE, name: runs.names.lookup('urn:x', 'x') };
  const y = { kind: NodeKind.ATTRIBUTE, name: runs.names.lookup('', 'y') };
  const any = { kind: NodeKind.ATTRIBUTE, name: ANY_NAME };
  const none = { kind: NodeKind.ATTRIBUTE, name: NO_NAME };

  it('counts the attributes of a run that pass a test, by name code', () => {
    const count = (first: number, limit: number, test: NodeTest) =>
      countAttributesMatching(runs, first, limit, test, attributeNameCode(runs, test));
    expect([x, y, any, none].map((test) => count(0, 3, test))).toEqual([2, 1, 3, 0]);
    expect([x, y, any, none].map((test) => count(2, 3, test))).toEqual([1, 0, 1, 0]);
    expect(count(1, 2, x)).toBe(0);
  });
});

describe('ChildIterator', () => {
  // 0 document, 1 a, 2 b, 3 "one", 4 c, 5 d, 6 "two", 7 e, 8 <?p?>, 9 f
  const elements = { kind: NodeKind.ELEMENT, name: ANY_NAME };

  it('gives the children of the parent it is reset to', () => {
    const children = new ChildIterator(tree, elements);
    expect(numbers(children.reset(1))).toEqual([2, 4, 9]);
    expect(numbers(children.reset(4))).toEqual([5, 7]);
  });

  it('moves on to the children of each parent an iterator gives', () => {
    const parents = new ChildIterator(tree, elements).reset(1);
    expect(numbers(new ChildIterator(tree, { kind: ANY_KIND, name: ANY_NAME }, parents))).toEqual([3, 5, 7]);
  });

  it('gives nothing for a name the tree lacks', () => {
    expect(numbers(new ChildIterator(tree, { kind: NodeKind.ELEMENT, name: NO_NAME }).reset(1))).toEqual([]);
  });
});
