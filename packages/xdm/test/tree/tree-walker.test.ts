import { NESTED_SOURCE, treeOf } from '@test/helpers/trees';
import { describe, expect, it } from 'vitest';
import { type Tree, XdmNode } from '@/index';
import { TreeWalker } from '@/tree/tree-walker';

/** What a walk reports, each node by its name or kind: `+` at a start, `-` at an end. */
function walk(tree: Tree, top?: number, onStart?: (walker: TreeWalker, label: string) => void): string {
  const walker = new TreeWalker(tree, top);
  const steps: string[] = [];
  while (walker.next()) {
    const node = XdmNode.of(tree, walker.node);
    const label = node.localName === '' ? node.kindName : node.localName;
    steps.push(`${walker.isEnd ? '-' : '+'}${label}`);
    if (!walker.isEnd) onStart?.(walker, label);
  }
  return steps.join(' ');
}

describe('TreeWalker', () => {
  it('gives each node as it starts, and each document and element again as it ends', () => {
    expect(walk(treeOf(NESTED_SOURCE))).toBe('+document +a +b +text +c -c -b +comment +d +e -e -d -a -document');
  });

  it('walks only the subtree of the node it starts at', () => {
    const tree = treeOf(NESTED_SOURCE);
    // Node 2 is `b`, and node 3 its text.
    expect(walk(tree, 2)).toBe('+b +text +c -c -b');
    expect(walk(tree, 3)).toBe('+text');
  });

  it('gives only the starts when asked for no ends, leaving out what is skipped', () => {
    const tree = treeOf(NESTED_SOURCE);
    const walker = new TreeWalker(tree);
    const names: string[] = [];
    while (walker.nextStart()) {
      const node = XdmNode.of(tree, walker.node);
      names.push(node.localName === '' ? node.kindName : node.localName);
      if (node.localName === 'b') walker.skip();
    }
    expect(names).toEqual(['document', 'a', 'b', 'comment', 'd', 'e']);
  });

  it('leaves out the node the walk starts at', () => {
    const steps = walk(treeOf(NESTED_SOURCE), 2, (walker) => walker.skip());
    expect(steps).toBe('+b');
  });

  it('leaves out an element with its content, or a node that has none, with no end', () => {
    const steps = walk(treeOf(NESTED_SOURCE), undefined, (walker, label) => {
      if (label === 'b' || label === 'comment') walker.skip();
    });
    expect(steps).toBe('+document +a +b +comment +d +e -e -d -a -document');
  });
});
