import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import { EventType } from '@exemplarjs/xml';

describe('SplicingReader.attributeValueLocation', () => {
  it('is in the document the attribute was read from, and undefined for one an overlay adds', () => {
    const files: Files = { 'file:///doc/sub/part.xml': '<p a="1"/>' };
    const reader = factory(files).createStreamReader({
      text: `<r ${XI} o="1"><xi:include href="sub/part.xml"/></r>`,
      systemId: MAIN,
    });
    const seen: unknown[] = [];
    for (let type = reader.next(); type !== EventType.END_DOCUMENT; type = reader.next()) {
      for (let i = 0; i < reader.attributeCount(); i++)
        seen.push([reader.attributeName(i), reader.attributeValueLocation(i)?.systemId]);
    }
    expect(seen).toEqual([
      ['o', MAIN],
      ['a', 'file:///doc/sub/part.xml'],
      ['xml:base', undefined],
    ]);
  });
});
