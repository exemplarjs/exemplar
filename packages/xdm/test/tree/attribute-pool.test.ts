import { describe, expect, it } from 'vitest';
import { NameTable, NodeKind } from '@/index';
import { AttributePool } from '@/tree/attribute-pool';

describe('AttributePool', () => {
  it('makes attributes that belong to no element, each with its name and value', () => {
    const names = new NameTable();
    const pool = new AttributePool(names);
    const id = pool.attribute('p:id', 'urn:p', 'a1');
    const other = pool.attribute('class', '', 'b');
    expect([id.kind, id.localName, id.namespaceURI, id.stringValue, id.parent]).toEqual([
      NodeKind.ATTRIBUTE,
      'id',
      'urn:p',
      'a1',
      null,
    ]);
    expect([other.localName, other.stringValue, other.tree === id.tree]).toEqual(['class', 'b', true]);
  });

  it('makes a bigger tree when one is full, each a row of attributes', () => {
    const pool = new AttributePool(new NameTable());
    const made = Array.from({ length: 50 }, (_, index) => pool.attribute(`a${index}`, '', String(index)));
    const trees = new Set(made.map((attribute) => attribute.tree));
    expect(trees.size).toBeGreaterThan(1);
    expect(made.every((attribute, index) => attribute.stringValue === String(index))).toBe(true);
    expect(made.every((attribute, index) => attribute.localName === `a${index}`)).toBe(true);
  });
});
