import { describe, expect, it } from 'vitest';
import { EMPTY_SEQUENCE, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import type { CallContext, FunctionImplementation } from '@exemplarjs/xpath/internal';
import { readDocument } from '@/runtime/documents/documents';
import { BASE_URI, codeOf, createResultCollector, parse, transformWithPromises } from '../../helpers/transform.ts';

/** A context `readDocument` passes to `fn:doc` as it is, which the stand-ins for `fn:doc` here do not read. */
const IGNORED_CONTEXT = undefined as unknown as CallContext;

/** A stand-in for `fn:doc` that records the URIs it is asked for and gives `value` for each. */
function docStub(value: XdmValue | Promise<XdmValue>, requested: string[]): FunctionImplementation {
  return ([uri]) => {
    const item = uri?.at(0) as { stringValue: string };
    requested.push(item.stringValue);
    return value;
  };
}

describe('readDocument', () => {
  it('asks fn:doc for the URI resolved against the base, and gives the document it reads, synchronously or asynchronously', async () => {
    const document = parse('<a/>');
    const requested: string[] = [];
    const now = readDocument(
      docStub(new SingletonSequence(document), requested),
      'b.xml',
      `${BASE_URI}d/`,
      IGNORED_CONTEXT
    );
    const pending = Promise.resolve(new SingletonSequence(document));
    const later = readDocument(docStub(pending, requested), 'c.xml', undefined, IGNORED_CONTEXT);
    expect([now, await later]).toEqual([document, document]);
    expect(requested).toEqual([`${BASE_URI}d/b.xml`, 'c.xml']);
  });

  it('raises FODC0002 when fn:doc reads no document', () => {
    /** Reads a document by a stand-in for `fn:doc` that reads none. */
    const read = (): XdmNode | Promise<XdmNode> =>
      readDocument(docStub(EMPTY_SEQUENCE, []), 'a.xml', undefined, IGNORED_CONTEXT);
    expect(codeOf(read)).toBe('FODC0002');
  });
});

describe('a document built from async content (XSLT §25.1)', () => {
  it('is finished once the content has been written', async () => {
    const declarations = `<xsl:template match="/"><xsl:result-document href="r.xml"><r><xsl:sequence select="w:wait('x')"/></r></xsl:result-document></xsl:template>`;
    const { options, results } = createResultCollector();
    await transformWithPromises(declarations, '<doc/>', options);
    expect(results).toEqual(['r.xml=<r>x</r>']);
  });
});
