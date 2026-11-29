import { describe, expect, it } from 'vitest';
import type { XdmNode } from '@exemplarjs/xdm';
import { ContextItem } from '@/expressions/values/context-item';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { ONE_NODE } from '@/types/static-type';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1">one</x><x n="2">two</x></r>');

describe('the context item', () => {
  it('is the item, once, as a value, a count, a truth and a string', () => {
    expectOutcomes(
      [
        ['.', 'document #0'],
        ['count(.)', 'xs:integer 1'],
        ['boolean(.)', 'xs:boolean true'],
        ['string(.)', 'xs:string onetwo'],
        ['head(.)', 'document #0'],
      ],
      { contextItem: TREE }
    );
    expectOutcomes(
      [
        ['.', 'function (anonymous)#undefined'],
        ['count(.)', 'xs:integer 1'],
        ['string(.)', 'error FOTY0014'],
        ['. = 5', 'error FOTY0013'],
      ],
      { contextItem: 5 as never }
    );
  });

  it('is each node of a step in a predicate or a path', () => {
    expectOutcomes(
      [
        ['//x[.]', 'element x #2, element x #4'],
        ['//x[. = "two"]', 'element x #4'],
        ['//x/string(.)', 'xs:string one, xs:string two'],
        ["//x[contains(., 'w')]", 'element x #4'],
        ['//x/.', 'element x #2, element x #4'],
        ['(1, 2)[.]', 'xs:integer 1, xs:integer 2'],
      ],
      { contextItem: TREE }
    );
  });

  it('answers of a node held by index from the tree', () => {
    const node = TREE.children()[0]?.children()[0] as XdmNode;
    const item = new ContextItem(ONE_NODE);
    expect(item.type).toEqual(ONE_NODE);
    expect(new ContextItem(undefined).type).toEqual({ items: 'any', cardinality: 'one' });
    const focus = new DynamicContext(node, 1, 1, [], {} as Environment);
    expect(item.effectiveBooleanValue(focus)).toBe(true);
    expect(item.evaluateAsString(focus)).toBe('one');
    expect(item.evaluateItem(focus)).toBe(node);
  });

  it('raises XPDY0002 when there is none', () => {
    expectOutcomes(
      [
        ['.', 'error XPDY0002'],
        ['count(.)', 'error XPDY0002'],
        ['string(.)', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });
});
