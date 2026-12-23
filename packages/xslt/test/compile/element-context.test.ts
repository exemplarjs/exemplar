import { describe, expect, it } from 'vitest';
import type { XdmNode } from '@exemplarjs/xdm';
import { ElementContext } from '@/compile/element-context';
import { documentElement } from '../helpers/transform.ts';

describe('the context an element gives its expressions', () => {
  it('reads the nearest version and xpath-default-namespace, and shares the namespaces of an element declaring none', () => {
    const outer =
      documentElement(`<a xsl:version="2.0" xsl:xpath-default-namespace="urn:d" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
      <b><c xmlns:p="urn:p"/></b></a>`);
    const middle = outer.children().find((child) => child.localName === 'b') as XdmNode;
    const inner = middle.children().find((child) => child.localName === 'c') as XdmNode;
    const known: (ElementContext | undefined)[] = [];
    const context = ElementContext.of(inner, known);
    expect([context.version, context.defaultElementNamespace, context.namespaces.get('p')]).toEqual([
      2,
      'urn:d',
      'urn:p',
    ]);
    expect(ElementContext.of(middle, known).namespaces).toBe(ElementContext.of(outer, known).namespaces);
  });

  it('gives NaN for the version and no default namespace where no element says one', () => {
    const context = ElementContext.of(documentElement('<a/>'), []);
    expect([context.version, context.defaultElementNamespace]).toEqual([Number.NaN, '']);
  });
});
