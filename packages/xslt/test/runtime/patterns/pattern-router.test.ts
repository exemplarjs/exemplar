import { describe, expect, it } from 'vitest';
import { NodeKind, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { ANY_ITEM_MATCHER } from '@/runtime/patterns/matchers';
import { findNamedElements, PatternRouter } from '@/runtime/patterns/pattern-router';
import {
  ANY_ITEM_KIND,
  ANY_NODE_KIND,
  type KeyCondition,
  NO_KEY_CONDITIONS,
  type RoutedPattern,
  TREE_NODE_KIND,
} from '@/runtime/patterns/patterns';
import { FunctionMatcher, TRANSFORM } from '../../helpers/patterns.ts';

/** A `tokenCondition` argument for a condition that decides the whole pattern. */
const WHOLE_PATTERN = true;
/** A `tokenCondition` argument for a condition that does not decide the whole pattern. */
const SUBPATTERN = false;

/** An entry known by a label. */
interface Entry extends RoutedPattern {
  readonly label: string;
}

/** How often key conditions were called. */
interface Counts {
  calls: number;
}

/** A key condition that holds when an attribute, `class` unless named, has a token, counting its calls. */
function tokenCondition(token: string, counts: Counts, isWholePattern: boolean, localName = 'class'): KeyCondition {
  const matcher = new FunctionMatcher((item) => {
    counts.calls++;
    return (item as XdmNode).attribute(localName)?.split(' ').includes(token) === true;
  });
  return { attribute: { namespaceURI: '', localName }, matcher, isWholePattern, readsName: false };
}

/** An entry for elements of a local name, or of any, with some key conditions. */
function entry(label: string, keyConditions: readonly KeyCondition[] = NO_KEY_CONDITIONS, localName?: string): Entry {
  const name = localName === undefined ? undefined : { namespaceURI: '', localName };
  return { label, kind: NodeKind.ELEMENT, name, matcher: ANY_ITEM_MATCHER, keyConditions };
}

/** A key condition on the name alone that holds for `p`; it counts each time it is called. */
function nameCondition(counts: Counts): KeyCondition {
  const matcher = new FunctionMatcher((item) => {
    counts.calls++;
    return (item as XdmNode).localName === 'p';
  });
  return { attribute: undefined, matcher, isWholePattern: true, readsName: true };
}

/** The child elements of a document's outermost element. */
function elementsOf(xml: string, builder = new XdmDocumentBuilder()): XdmNode[] {
  return (builder.parse(xml).children()[0] as XdmNode).children();
}

/** The labels of some entries, in order. */
const labelsOf = (entries: readonly Entry[]): string[] => entries.map((each) => each.label);

describe('PatternRouter', () => {
  it('asks a key condition once for each value of the attribute, and caches the answer', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)]), entry('any')]);
    const [first, second, third] = elementsOf('<r><p class="x"/><p class="x"/><p class="y"/></r>') as [
      XdmNode,
      XdmNode,
      XdmNode,
    ];
    const forX = router.candidatesFor(first, TRANSFORM);
    expect(labelsOf(forX.entries)).toEqual(['x', 'any']);
    expect(forX.knownMatches).toEqual([true, false]);
    expect(router.candidatesFor(second, TRANSFORM)).toBe(forX);
    expect(counts.calls).toBe(1);
    const forY = router.candidatesFor(third, TRANSFORM);
    expect(labelsOf(forY.entries)).toEqual(['any']);
    expect(forY.knownMatches).toBeUndefined();
    expect(counts.calls).toBe(2);
  });

  it('routes on the attribute most entries test, and asks each entry its condition on that one', () => {
    const counts = { calls: 0 };
    const both = entry('both', [
      tokenCondition('a', counts, SUBPATTERN, 'role'),
      tokenCondition('x', counts, SUBPATTERN),
    ]);
    const router = new PatternRouter([
      both,
      entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)]),
      entry('y', [tokenCondition('y', counts, WHOLE_PATTERN)]),
    ]);
    const [element] = elementsOf('<r><p class="x" role="b"/></r>') as [XdmNode];
    // The entry for both attributes is left in on its class condition; its matcher still tests the role.
    expect(labelsOf(router.candidatesFor(element, TRANSFORM).entries)).toEqual(['both', 'x']);
  });

  it('asks a condition on the name alone once for each name', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('p', [nameCondition(counts)]), entry('any')]);
    const found = elementsOf('<r><p/><q/><p/><q/></r>').map((each) =>
      labelsOf(router.candidatesFor(each, TRANSFORM).entries)
    );
    expect(found).toEqual([['p', 'any'], ['any'], ['p', 'any'], ['any']]);
    expect(counts.calls).toBe(2);
  });

  it('shares a route between trees whose names are in tables of their own', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)])]);
    for (const builder of [new XdmDocumentBuilder(), new XdmDocumentBuilder()])
      for (const element of elementsOf('<r><p class="x"/></r>', builder)) router.candidatesFor(element, TRANSFORM);
    expect(counts.calls).toBe(1);
  });

  it('shares one route among the names no entry names, so that it grows only with the names its entries name', () => {
    const router = new PatternRouter([entry('any'), entry('p', NO_KEY_CONDITIONS, 'p')]);
    const [a, b, p] = elementsOf('<r><a/><b/><p/></r>') as [XdmNode, XdmNode, XdmNode];
    expect(router.candidatesFor(a, TRANSFORM)).toBe(router.candidatesFor(b, TRANSFORM));
    expect(labelsOf(router.candidatesFor(b, TRANSFORM).entries)).toEqual(['any']);
    expect(labelsOf(router.candidatesFor(p, TRANSFORM).entries)).toEqual(['any', 'p']);
  });

  it('shares the answers of conditions that do not read the name among the names no entry names', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)])]);
    for (const element of elementsOf('<r><p class="x"/><q class="x"/></r>')) router.candidatesFor(element, TRANSFORM);
    expect(counts.calls).toBe(1);
  });

  it('stops routing names on a condition that reads them past the routed-name limit', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('p', [nameCondition(counts)])]);
    const beyondRoutedNameLimit = Array.from({ length: 1100 }, (_, index) => `<e${index}/>`).join('');
    for (const element of elementsOf(`<r>${beyondRoutedNameLimit}</r>`)) router.candidatesFor(element, TRANSFORM);
    const callsBefore = counts.calls;
    expect(callsBefore).toBe(1024);
    const [element] = elementsOf('<r><p/></r>') as [XdmNode];
    const candidates = router.candidatesFor(element, TRANSFORM);
    expect(labelsOf(candidates.entries)).toEqual(['p']);
    expect(candidates.knownMatches).toBeUndefined();
    expect(counts.calls).toBe(callsBefore);
  });

  it('gives every candidate for a value longer than the routed-value length limit', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)]), entry('any')]);
    const [element] = elementsOf(`<r><p class="x ${'y'.repeat(300)}"/></r>`) as [XdmNode];
    const candidates = router.candidatesFor(element, TRANSFORM);
    expect(labelsOf(candidates.entries)).toEqual(['x', 'any']);
    expect(candidates.knownMatches).toBeUndefined();
    expect(counts.calls).toBe(0);
  });

  it('stops routing a name whose attribute has more values than the routed-value limit', () => {
    const counts = { calls: 0 };
    const router = new PatternRouter([entry('x', [tokenCondition('x', counts, WHOLE_PATTERN)]), entry('any')]);
    const beyondRoutedValueLimit = Array.from({ length: 1100 }, (_, index) => `<p class="v${index}"/>`).join('');
    for (const element of elementsOf(`<r>${beyondRoutedValueLimit}</r>`)) router.candidatesFor(element, TRANSFORM);
    const callsBefore = counts.calls;
    const [element] = elementsOf('<r><p class="x"/></r>') as [XdmNode];
    const candidates = router.candidatesFor(element, TRANSFORM);
    expect(labelsOf(candidates.entries)).toEqual(['x', 'any']);
    expect(candidates.knownMatches).toBeUndefined();
    expect(counts.calls).toBe(callsBefore);
  });

  it('gives the entries for a node by its kind and name alone', () => {
    const text: Entry = { ...entry('text'), kind: NodeKind.TEXT };
    const router = new PatternRouter([entry('p', NO_KEY_CONDITIONS, 'p'), text, entry('any')]);
    const [p, q] = elementsOf('<r><p>t</p><q/></r>') as [XdmNode, XdmNode];
    expect(labelsOf(router.forNode(p.tree, p.index))).toEqual(['p', 'any']);
    expect(labelsOf(router.forNode(q.tree, q.index))).toEqual(['any']);
    expect(labelsOf(router.forNode(p.tree, p.index + 1))).toEqual(['text']);
  });

  it('gives the entries that can match attributes and namespace nodes: their own kind, any node or any item', () => {
    const attribute: Entry = { ...entry('attribute'), kind: NodeKind.ATTRIBUTE };
    const namespace: Entry = { ...entry('namespace'), kind: NodeKind.NAMESPACE };
    const anyNode: Entry = { ...entry('node'), kind: ANY_NODE_KIND };
    const anyItem: Entry = { ...entry('item'), kind: ANY_ITEM_KIND };
    const treeNode: Entry = { ...entry('tree node'), kind: TREE_NODE_KIND };
    const router = new PatternRouter([attribute, namespace, anyNode, anyItem, treeNode, entry('element')]);
    expect(labelsOf(router.forKind(NodeKind.ATTRIBUTE))).toEqual(['attribute', 'node', 'item']);
    expect(labelsOf(router.forKind(NodeKind.NAMESPACE))).toEqual(['namespace', 'node', 'item']);
    const [p] = elementsOf('<r><p/></r>') as [XdmNode];
    expect(labelsOf(router.forNode(p.tree, p.index))).toEqual(['node', 'item', 'tree node', 'element']);
  });

  it('gives no entries for a kind no entry can match', () => {
    const router = new PatternRouter([entry('element')]);
    expect(router.forKind(NodeKind.ATTRIBUTE)).toEqual([]);
  });
});

describe('findNamedElements', () => {
  /** The target of elements of a local name. */
  const named = (localName: string) => ({ kind: NodeKind.ELEMENT, name: { namespaceURI: '', localName } });

  it('finds the elements of the names the patterns name, in document order', () => {
    const [p, q, , lastP] = elementsOf('<r><p/><q/><x/><p/></r>') as [XdmNode, XdmNode, XdmNode, XdmNode];
    const found = findNamedElements([named('q'), named('p')], p.tree);
    expect([...(found ?? [])]).toEqual([p.index, q.index, lastP.index]);
  });

  it('passes over a name no node of the tree has', () => {
    const [p] = elementsOf('<r><p/></r>') as [XdmNode];
    expect([...(findNamedElements([named('absent'), named('p')], p.tree) ?? [])]).toEqual([p.index]);
    expect([...(findNamedElements([named('absent')], p.tree) ?? [])]).toEqual([]);
  });

  it('finds none when a pattern can match nodes of another kind or elements of any name', () => {
    const [p] = elementsOf('<r><p/></r>') as [XdmNode];
    expect(findNamedElements([named('p'), { kind: NodeKind.TEXT, name: undefined }], p.tree)).toBeUndefined();
    expect(findNamedElements([{ kind: NodeKind.ELEMENT, name: undefined }], p.tree)).toBeUndefined();
  });
});
