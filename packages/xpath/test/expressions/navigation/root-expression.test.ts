import { describe, it } from 'vitest';
import { elementRoot, parse } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('the root of the tree', () => {
  it('is the document of the context node', () => {
    const tree = parse('<r><x/></r>');
    expectOutcomes(
      [
        ['/', 'document #0'],
        ['count(/)', 'xs:integer 1'],
        ['/r', 'element r #1'],
        ['string(/)', 'xs:string '],
      ],
      { contextItem: tree.children()[0]?.children()[0] ?? null }
    );
  });

  it('raises XPDY0050 in a tree with no document, XPTY0020 for an item that is no node, and XPDY0002 for none', () => {
    expectOutcomes(
      [
        ['/', 'error XPDY0050'],
        ['/r', 'error XPDY0050'],
      ],
      { contextItem: elementRoot() }
    );
    expectOutcomes(
      [
        ['(1)[/]', 'error XPTY0020'],
        ['/', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});
