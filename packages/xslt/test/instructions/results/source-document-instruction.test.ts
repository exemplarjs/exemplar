import { describe, expect, it } from 'vitest';
import {
  BASE_URI,
  createAnyURIResolverOptions,
  withAsyncResolver,
  rootTemplate,
  transform,
  transformAsync,
} from '../../helpers/transform.ts';

/** A template that reads `a.xml` with `xsl:source-document` and writes its element's name, position and size. */
const SOURCE_DOCUMENT_TEMPLATE = rootTemplate(`<xsl:source-document href="{'${BASE_URI}a.xml'}">
  <xsl:value-of select="name(*), position(), last()"/></xsl:source-document>`);

/** Options whose resolver answers with a promise of the document `<a/>`. */
const ASYNC_RESOLVER_OPTIONS = withAsyncResolver(createAnyURIResolverOptions('<a/>'));

describe('xsl:source-document (XSLT §18.1)', () => {
  it('runs its body with the document it reads as the focus, read synchronously or awaited', async () => {
    expect(transform(SOURCE_DOCUMENT_TEMPLATE, '<doc/>', createAnyURIResolverOptions('<a/>'))).toBe('a 1 1');
    expect(await transformAsync(SOURCE_DOCUMENT_TEMPLATE, '<doc/>', ASYNC_RESOLVER_OPTIONS)).toBe('a 1 1');
  });
});
