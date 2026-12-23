import { describe, expect, it } from 'vitest';
import { createCollectingListener, rootTemplate, transform } from '../../helpers/transform.ts';

/** What a rule for the document gives, with the messages' error codes and texts and the codes of the warnings it raises. */
function transformWithListener(body: string): { result: string; messages: string[]; warnings: string[] } {
  const { listener, messages, warnings } = createCollectingListener();
  const result = transform(rootTemplate(body), '<doc/>', { listener });
  return {
    result,
    messages: messages.map(({ errorCode, text }) => `${errorCode} ${text}`),
    warnings: warnings.map(({ code }) => code),
  };
}

/** The code a terminating message with the `error-code` attribute given raises, caught as `$err:code`. */
function codeRaisedWith(errorCode: string): string {
  const message = `<xsl:message terminate="yes" error-code="${errorCode}"/>`;
  return transform(
    rootTemplate(
      `<xsl:try>${message}<xsl:catch select="'Q{' || namespace-uri-from-QName($err:code) || '}' || local-name-from-QName($err:code)"/></xsl:try>`
    )
  );
}

describe('the error code of xsl:message (XSLT §23.1)', () => {
  it('is the EQName error-code gives, an unprefixed one in no namespace', () => {
    expect(['f:E', "{'f:' || 'E'}", 'Q{{urn:x}}E', 'E'].map((errorCode) => codeRaisedWith(errorCode))).toEqual([
      'Q{urn:f}E',
      'Q{urn:f}E',
      'Q{urn:x}E',
      'Q{}E',
    ]);
  });

  it('is XTMM9000 when error-code gives no name, or what is no EQName, then with a warning', () => {
    const standard = 'Q{http://www.w3.org/2005/xqt-errors}XTMM9000';
    expect(["{''}", '1bad', "{'1bad'}", "{'zz:E'}"].map((errorCode) => codeRaisedWith(errorCode))).toEqual([
      standard,
      standard,
      standard,
      standard,
    ]);
    expect(transformWithListener(`<xsl:message error-code="{'zz:E'}">m</xsl:message>`)).toEqual({
      result: '',
      messages: ['XTMM9000 m'],
      warnings: ['XTSE0280'],
    });
  });
});

describe('the content of xsl:message (XSLT §23.1)', () => {
  it('is empty when making it raises an error, which the run goes on from with a warning', () => {
    expect(
      transformWithListener(`<xsl:message select="'kept'"><xsl:sequence select="error()"/></xsl:message>done`)
    ).toEqual({ result: 'done', messages: ['XTMM9000 '], warnings: ['FOER0000'] });
  });
});
