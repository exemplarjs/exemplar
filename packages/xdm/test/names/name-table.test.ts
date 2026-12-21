import { describe, expect, it } from 'vitest';
import { slotOf } from '@exemplarjs/xml/internal';
import { NameTable, NO_NAME, SEVERAL_CODES } from '@/index';

/** Two different names that `slotOf` puts in the same slot. */
function namesInOneSlot(): [string, string] {
  const bySlot = new Map<number, string>();
  for (let i = 0; ; i++) {
    const name = `n${i}`;
    const slot = slotOf(name);
    const other = bySlot.get(slot);
    if (other !== undefined) return [other, name];
    bySlot.set(slot, name);
  }
}

/** How many codes a new table holds: that of `xml`, which names a namespace node of every element. */
const INITIAL_SIZE = 1;

describe('NameTable', () => {
  it('starts with the name of the xml namespace node', () => {
    const names = new NameTable();
    expect(names.size).toBe(INITIAL_SIZE);
    expect(names.lookup('', 'xml')).toBe(names.expandedName(names.code('xml', '')));
  });

  it('gives a name the same code each time', () => {
    const names = new NameTable();
    const code = names.code('item', '');
    expect(names.code('item', '')).toBe(code);
    expect(names.code('other', '')).not.toBe(code);
    expect(names.size).toBe(INITIAL_SIZE + 2);
  });

  it('keeps the prefix, namespace and local name', () => {
    const names = new NameTable();
    const name = names.qName(names.code('x:item', 'urn:x'));
    expect([name.prefix, name.namespaceURI, name.localName]).toEqual(['x', 'urn:x', 'item']);
    expect(names.qName(names.code('plain', '')).prefix).toBe('');
    expect(names.qualifiedName(names.code('x:item', 'urn:x'))).toBe('x:item');
  });

  it('gives a qualified name in another namespace a code of its own', () => {
    const names = new NameTable();
    const first = names.code('x:item', 'urn:one');
    const second = names.code('x:item', 'urn:two');
    expect(second).not.toBe(first);
    expect(names.code('x:item', 'urn:two')).toBe(second);
    expect(names.code('x:item', 'urn:one')).toBe(first);
    expect(names.qName(second).namespaceURI).toBe('urn:two');
  });

  it('gives names that differ only in prefix one expanded-name id', () => {
    const names = new NameTable();
    const a = names.code('a:item', 'urn:x');
    const b = names.code('b:item', 'urn:x');
    const other = names.code('item', '');
    expect(names.expandedName(a)).toBe(names.expandedName(b));
    expect(names.expandedName(other)).not.toBe(names.expandedName(a));
    expect(names.expandedNames[b]).toBe(names.expandedName(a));
  });

  it('gives the one code of an expanded name, or says several codes share it', () => {
    const names = new NameTable();
    const item = names.code('item', '');
    const a = names.code('a:x', 'urn:x');
    names.code('b:x', 'urn:x');
    expect(names.singleCode(names.expandedName(item))).toBe(item);
    expect(names.singleCode(names.expandedName(a))).toBe(SEVERAL_CODES);
  });

  it('looks up expanded names without adding them', () => {
    const names = new NameTable();
    const code = names.code('p:item', 'urn:x');
    expect(names.lookup('urn:x', 'item')).toBe(names.expandedName(code));
    expect(names.lookup('urn:y', 'item')).toBe(NO_NAME);
    expect(names.size).toBe(INITIAL_SIZE + 1);
  });

  it('says whether it holds a name in a namespace, or with a local name', () => {
    const names = new NameTable();
    names.code('p:item', 'urn:x');
    names.code('title', '');
    expect(['urn:x', '', 'urn:y'].map((uri) => names.containsNamespace(uri))).toEqual([true, true, false]);
    expect(['item', 'title', 'p'].map((localName) => names.containsLocalName(localName))).toEqual([true, true, false]);
  });

  it('returns the same codes for a prefixed name looked up in alternating namespaces', () => {
    const names = new NameTable();
    const one = names.code('x:item', 'urn:one');
    const two = names.code('x:item', 'urn:two');
    for (let i = 0; i < 3; i++) {
      expect(names.code('x:item', 'urn:one')).toBe(one);
      expect(names.code('x:item', 'urn:two')).toBe(two);
    }
  });

  it('gives different codes to names in the same slot', () => {
    const [first, second] = namesInOneSlot();
    const names = new NameTable();
    const firstCode = names.code(first, '');
    const secondCode = names.code(second, '');
    expect(secondCode).not.toBe(firstCode);
    for (let i = 0; i < 3; i++) {
      expect(names.code(first, '')).toBe(firstCode);
      expect(names.code(second, '')).toBe(secondCode);
    }
  });

  it('gives the empty name a code of its own', () => {
    const names = new NameTable();
    const item = names.code('item', '');
    const empty = names.code('', '');
    expect(empty).not.toBe(item);
    expect(names.code('', '')).toBe(empty);
  });

  it('keeps one copy of each namespace URI', () => {
    const names = new NameTable();
    const uri = names.namespace('urn:a-namespace-longer-than-a-slice');
    expect(names.namespace(`urn:a-namespace-longer-than-a-slice${''}`)).toBe(uri);
    expect(names.namespace('')).toBe('');
    expect(names.qName(names.code('item', uri)).namespaceURI).toBe(uri);
  });
});
