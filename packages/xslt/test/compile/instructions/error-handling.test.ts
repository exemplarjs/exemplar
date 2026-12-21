import { describe, expect, it } from 'vitest';
import { compileCodeOf, rootTemplate, transform } from '../../helpers/transform.ts';

/** A template that raises the error `Q{urn:e}x` and catches what `errors` names. */
function catchTemplate(errors: string): string {
  return `<xsl:template match="/"><xsl:try select="error(QName('urn:e', 'x'))">
    <xsl:catch errors="${errors}">caught</xsl:catch><xsl:catch>missed</xsl:catch></xsl:try></xsl:template>`;
}

describe('xsl:catch errors (XSLT §8.3)', () => {
  it('catches by any of the forms of a name test', () => {
    const tests = ['Q{urn:e}*', 'Q{urn:e}x', '*:x', 'e:*', 'e:x', '*', 'Q{urn:other}* Q{urn:e}x'];
    const caught = tests.map((test) => transform(catchTemplate(test).replace('<xsl:try', '<xsl:try xmlns:e="urn:e"')));
    expect(caught).toEqual(tests.map(() => 'caught'));
  });

  it('does not catch by a name test that does not match', () => {
    expect(transform(catchTemplate('Q{urn:other}* *:y'))).toBe('missed');
  });

  it('raises XTSE0280 for a prefix that is not declared', () => {
    expect(compileCodeOf(catchTemplate('nope:*'))).toBe('XTSE0280');
  });
});

describe('xsl:try with rollback-output="no" (XSLT §8.3)', () => {
  it('attempts its select expression, or its empty content, as with rollback', () => {
    const body = `<xsl:try rollback-output="no" select="error()"><xsl:catch>c</xsl:catch></xsl:try>
      <xsl:try rollback-output="no"><xsl:catch>c</xsl:catch></xsl:try>.`;
    expect(transform(rootTemplate(body))).toBe('c.');
  });
});

describe('xsl:message (XSLT §23.1)', () => {
  it('raises XTSE0020 for a constant terminate that is neither yes nor no', () => {
    expect(compileCodeOf(rootTemplate('<xsl:message terminate="maybe"/>'))).toBe('XTSE0020');
  });
});

describe('xsl:assert (XSLT §23.2)', () => {
  it('is compiled for its static errors when assertions are off', () => {
    expect(compileCodeOf(rootTemplate('<xsl:assert test="1 +"/>'))).toBe('XPST0003');
  });
});
