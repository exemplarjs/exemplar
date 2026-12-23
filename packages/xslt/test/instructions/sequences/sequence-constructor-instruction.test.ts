import { describe, expect, it } from 'vitest';
import type { XsltException } from '@/index';
import {
  errorOf,
  lineOf,
  rootTemplate,
  transform,
  transformWithPromises,
  PAUSE_DECLARATIONS,
} from '../../helpers/transform.ts';

describe('a sequence constructor (XSLT §5.7)', () => {
  it('runs its instructions in turn, awaiting each async one before the next', async () => {
    const declarations = rootTemplate('<r><a/><xsl:value-of select="w:wait(1)"/><b/></r>');
    expect(await transformWithPromises(declarations)).toBe('<r><a/>1<b/></r>');
  });

  it('passes on an error an instruction raises, located at that instruction', () => {
    const declarations = rootTemplate(`<r><a/>
      <xsl:value-of select="1 idiv 0"/></r>`);
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['FOAR0001', lineOf(declarations, '<xsl:value-of')]);
  });

  it('passes on an error an instruction raises after an await, located at that instruction', async () => {
    const declarations = rootTemplate(`<r><a/>
      <xsl:value-of select="w:wait(1) idiv 0"/><b/></r>`);
    const error = await transformWithPromises(declarations).then(
      () => undefined,
      (error_: unknown) => error_ as XsltException
    );
    expect([error?.code, error?.location?.line]).toEqual([
      'FOAR0001',
      lineOf(PAUSE_DECLARATIONS + declarations, '<xsl:value-of'),
    ]);
  });
});
