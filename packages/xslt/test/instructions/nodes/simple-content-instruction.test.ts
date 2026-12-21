import { describe, expect, it } from 'vitest';
import {
  WITHOUT_PROMISES,
  PAUSE_DECLARATIONS,
  rootTemplate,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** A template making an attribute, a comment and text from async values. */
const ASYNC_CONTENT_TEMPLATE = rootTemplate(`<e>
  <xsl:attribute name="a" select="w:wait((1, 2))"/><xsl:comment select="w:wait('c')"/><xsl:value-of select="w:wait('t')"/>
</e>`);

describe('simple content (XSLT §5.7.2)', () => {
  it('awaits an async value in an async run, and reads it synchronously in a synchronous one', async () => {
    expect(await transformWithPromises(ASYNC_CONTENT_TEMPLATE)).toBe('<e a="1 2"><!--c-->t</e>');
    expect(transform(PAUSE_DECLARATIONS + ASYNC_CONTENT_TEMPLATE, '<doc/>', WITHOUT_PROMISES)).toBe(
      '<e a="1 2"><!--c-->t</e>'
    );
  });
});
