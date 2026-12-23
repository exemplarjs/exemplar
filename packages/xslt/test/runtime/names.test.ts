import { describe, expect, it } from 'vitest';
import type { XdmNode } from '@exemplarjs/xdm';
import { namespacesOf } from '@/runtime/names';
import { documentElement } from '../helpers/transform.ts';

describe('namespacesOf', () => {
  it("gives an attribute its element's namespaces, and a node with no element none", () => {
    const element = documentElement('<a xmlns="urn:d" xmlns:p="urn:p" x="1"/>');
    const namespaces = namespacesOf(element.attributes()[0] as XdmNode);
    expect([namespaces.get(''), namespaces.get('p')]).toEqual(['urn:d', 'urn:p']);
    expect(namespacesOf(element.parent as XdmNode).size).toBe(0);
  });
});
