import { describe, expect, it } from 'vitest';
import { ElementStack } from '@/cursor/elements/element-stack';
import { XmlAttributeScopes } from '@/cursor/elements/xml-attribute-scopes';

/** An element stack whose open elements have the serial numbers given, outermost first. */
function createElementStack(...serials: number[]): ElementStack {
  const elements = new ElementStack();
  elements.serials.push(...serials);
  return elements;
}

describe('XmlAttributeScopes', () => {
  it('gives the attributes of the open elements above a depth, outermost first', () => {
    const elements = createElementStack(1, 2, 3);
    const scopes = new XmlAttributeScopes(elements);
    scopes.recordXmlAttribute(0, 'xml:lang', 'en');
    scopes.recordXmlAttribute(2, 'xml:space', 'preserve');
    scopes.recordXmlAttribute(2, 'xml:base', 'b/');
    expect([scopes.ancestorAttributes(0), scopes.ancestorAttributes(1), scopes.ancestorAttributes(3)]).toEqual([
      [],
      [['xml:lang', 'en']],
      [
        ['xml:lang', 'en'],
        ['xml:space', 'preserve'],
        ['xml:base', 'b/'],
      ],
    ]);
  });

  it('leaves out the attributes of elements that have ended, and forgets them once another element records some', () => {
    const elements = createElementStack(1, 2);
    const scopes = new XmlAttributeScopes(elements);
    scopes.recordXmlAttribute(0, 'xml:lang', 'en');
    scopes.recordXmlAttribute(1, 'xml:base', 'a/');
    // The element at depth 1 ends, and another starts there.
    elements.serials[1] = 3;
    expect(scopes.ancestorAttributes(2)).toEqual([['xml:lang', 'en']]);
    scopes.recordXmlAttribute(1, 'xml:base', 'c/');
    expect(scopes.ancestorAttributes(2)).toEqual([
      ['xml:lang', 'en'],
      ['xml:base', 'c/'],
    ]);
  });
});
