import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  codeOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
  PAUSE_DECLARATIONS,
  WITH_PROMISES,
} from '../../helpers/transform.ts';

/** The result of a rule for the document, compiled with assertions enabled. */
function transformWithAssertions(body: string): string {
  return transform(rootTemplate(body), '<doc/>', {}, { enableAssertions: true });
}

/** What a catch of a failed assertion sees: the local part of `$err:code`, `$err:description` and the name of the message's element. */
const CATCH = `<xsl:catch select="string-join((local-name-from-QName($err:code), $err:description, $err:value/*/name()), ' ')"/>`;

describe('xsl:assert (XSLT §23.2)', () => {
  it('does nothing when its test holds, and stops what follows with XTMM9001 when it does not', () => {
    expect(transformWithAssertions('<xsl:assert test="exists(doc)"/>held')).toBe('held');
    expect(codeOf(() => transformWithAssertions('<xsl:assert test="empty(doc)"/>held'))).toBe('XTMM9001');
  });

  it('fails as a false test does for a test that raises a dynamic error', () => {
    const [falseTest, ...failing] = ['false()', 'error()', '(1, 2)'].map((test) =>
      transformWithAssertions(`<xsl:try><xsl:assert test="${test}"/>${CATCH}</xsl:try>`)
    );
    expect(falseTest).toMatch(/^XTMM9001 /);
    expect(failing).toEqual([falseTest, falseTest]);
  });

  it('raises the error its error-code names, with its content as the description and the document as the value', () => {
    const body = `<xsl:try><xsl:assert test="false()" select="'why'" error-code="f:Broken"><b/></xsl:assert>${CATCH}</xsl:try>`;
    expect(transformWithAssertions(body)).toBe('Broken why b');
  });

  it('is not evaluated when assertions are not enabled', () => {
    expect(transform(rootTemplate('<xsl:assert test="false()"/>ran'))).toBe('ran');
  });

  it('awaits an async test and content', async () => {
    const body = `<xsl:assert test="w:wait(true())"/><xsl:try><xsl:assert test="w:wait(false())" select="w:wait('waited')"/>${CATCH}</xsl:try>`;
    const executable = new XsltCompiler({ enableAssertions: true }).compile(
      stylesheet(PAUSE_DECLARATIONS + rootTemplate(body))
    );
    expect(await executable.transformAsync(parse('<doc/>'), WITH_PROMISES)).toBe('XTMM9001 waited');
  });
});
