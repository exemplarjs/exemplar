import { describe, expect, it } from 'vitest';
import { EventType, XMLInputFactory } from '@/index';

/** The text of each character-data, CDATA and comment event in a document, in order. */
function texts(xml: string): string[] {
  const reader = new XMLInputFactory().createStreamReader(xml);
  const found: string[] = [];
  for (let event = reader.next(); event !== EventType.END_DOCUMENT; event = reader.next()) {
    if (event === EventType.CHARACTERS || event === EventType.CDATA || event === EventType.COMMENT)
      found.push(reader.text());
  }
  return found;
}

describe('tokenText', () => {
  it('normalizes CR LF and lone CR in text, CDATA and comments (§2.11)', () => {
    expect(texts('<a>x\r\ny\rz<![CDATA[c\r\nd]]><!--e\rf--></a>')).toEqual(['x\ny\nz', 'c\nd', 'e\nf']);
  });

  it('decodes references in text with line ends to normalize, and leaves text without references as it is', () => {
    expect(texts('<a>x&amp;\r\n&#13;y</a>')).toEqual(['x&\n\ry']);
    expect(texts('<a>&lt;\r\r\n</a><!-- &amp;\r -->')).toEqual(['<\n\n', ' &amp;\n ']);
  });
});

describe('the DOCTYPE', () => {
  it.each([
    ['CR LF', '1.0', '\r\n'],
    ['CR', '1.0', '\r'],
    ['NEL', '1.1', '\u0085'],
    ['LS', '1.1', '\u2028'],
    ['CR NEL', '1.1', '\r\u0085'],
  ])('has %s in XML %s turned into LF, in its text and its internal subset (§2.11)', (_name, version, lineEnd) => {
    const doctype = "<!DOCTYPE a [~<!ENTITY~e 'v'>~]>";
    const reader = new XMLInputFactory().createStreamReader(
      `<?xml version="${version}"?>${doctype.replaceAll('~', lineEnd)}<a/>`
    );
    expect(reader.next()).toBe(EventType.DTD);
    expect(reader.text()).toBe(doctype.replaceAll('~', '\n'));
    expect(reader.doctype().internalSubset).toBe("\n<!ENTITY\ne 'v'>\n");
  });
});
