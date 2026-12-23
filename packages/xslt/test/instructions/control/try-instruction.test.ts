import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  errorOf,
  lineOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
  transformWithPromises,
} from '../../helpers/transform.ts';

/** The system ID the stylesheets of `transformFrom` are read from. */
const MODULE_URI = `${BASE_URI}try.xsl`;

/** The serialized result of a rule for the document, compiled from a stylesheet read from `MODULE_URI`. */
function transformFrom(body: string): string {
  return new XsltCompiler()
    .compile({ text: stylesheet(rootTemplate(body)), systemId: MODULE_URI })
    .transform(parse('<doc/>'));
}

describe('the variables xsl:catch binds (XSLT §8.3)', () => {
  it('give the code, description and value of fn:error, and where it was raised', () => {
    const body = `<xsl:try><xsl:sequence select="error(QName('urn:x', 'E'), 'went wrong', (1, 2))"/>
      <xsl:catch><xsl:value-of select="namespace-uri-from-QName($err:code), local-name-from-QName($err:code), $err:description, $err:value, $err:module, $err:line-number" separator="|"/></xsl:catch></xsl:try>`;
    const line = lineOf(rootTemplate(body), 'went wrong');
    expect(transformFrom(body)).toBe(`urn:x|E|went wrong|1|2|${MODULE_URI}|${line}`);
  });

  it('give no module for a stylesheet with no system ID', () => {
    const body = `<xsl:try select="1 idiv 0"><xsl:catch select="count($err:module), $err:line-number gt 0, count($err:value)"/></xsl:try>`;
    expect(transform(rootTemplate(body))).toBe('0 true 0');
  });

  it('give the document of a terminating xsl:message as its value', () => {
    const body = `<xsl:try><xsl:message terminate="yes" select="'stop'"><b/></xsl:message>
      <xsl:catch select="$err:value instance of document-node(), name($err:value/*), $err:description"/></xsl:try>`;
    expect(transform(rootTemplate(body))).toBe('true b stop');
  });

  it('give the innermost catch its own error, and the outer one its own once the inner has finished', () => {
    const body = `<xsl:try><xsl:sequence select="error(QName('', 'A'))"/><xsl:catch>
      <xsl:try><xsl:sequence select="error(QName('', 'B'))"/><xsl:catch select="string($err:code)"/></xsl:try>
      <xsl:value-of select="$err:code"/></xsl:catch></xsl:try>`;
    expect(transform(rootTemplate(body))).toBe('BA');
  });
});

describe('which xsl:catch runs (XSLT §8.3)', () => {
  it('is the first whose errors name the error, by any name test', () => {
    const catches = `<xsl:catch errors="err:XPTY0004">type</xsl:catch><xsl:catch errors="err:XTDE0640 *:FOAR0001">arithmetic</xsl:catch><xsl:catch>any</xsl:catch>`;
    expect(transform(rootTemplate(`<xsl:try select="1 idiv 0">${catches}</xsl:try>`))).toBe('arithmetic');
  });

  it('is none for an error no catch names, which passes on', () => {
    const body = `<xsl:try select="1 idiv 0"><xsl:catch errors="err:XPTY0004 Q{urn:x}*">caught</xsl:catch></xsl:try>`;
    expect(codeOf(() => transform(rootTemplate(body)))).toBe('FOAR0001');
  });

  it('is none for an error raised while a global variable is evaluated (XSLT §8.3)', () => {
    const declarations = `<xsl:variable name="g" select="error()"/>${rootTemplate('<xsl:try select="$g"><xsl:catch>caught</xsl:catch></xsl:try>')}`;
    expect(codeOf(() => transform(declarations))).toBe('FOER0000');
  });

  it('is never a sibling for an error a catch raises, which an outer xsl:try can catch', () => {
    const inner = `<xsl:try select="1 idiv 0"><xsl:catch select="error(QName('', 'Inner'))"/><xsl:catch>sibling</xsl:catch></xsl:try>`;
    expect(transform(rootTemplate(`<xsl:try>${inner}<xsl:catch select="string($err:code)"/></xsl:try>`))).toBe('Inner');
  });
});

describe('what xsl:try tries (XSLT §8.3)', () => {
  it('catches an error its select raises only once the value is read, as for a later item of a sequence', () => {
    const body = `<xsl:try select="(1 to 10) ! (10 idiv (. - 5))"><xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(transform(rootTemplate(body))).toBe('caught');
  });

  it('catches an error raised adding its value to the output, and rolls back what it made', () => {
    const body = `<out><b/><xsl:try><x/><xsl:attribute name="a">1</xsl:attribute><xsl:catch select="string($err:code)"/></xsl:try></out>`;
    expect(transform(rootTemplate(body))).toBe('<out><b/>err:XTDE0410</out>');
  });

  it('awaits an async value, and a catch of an error raised after the await', async () => {
    const body = `<xsl:try select="w:wait(1) idiv 0"><xsl:catch select="w:wait('caught')"/></xsl:try>|<xsl:try select="w:wait(2)"><xsl:catch/></xsl:try>`;
    expect(await transformWithPromises(rootTemplate(body))).toBe('caught|2');
  });
});

describe('xsl:try with rollback-output="no" (XSLT §8.3.1)', () => {
  /** An attempt that writes `written`, then raises FOAR0001, with a catch that writes `caught`. */
  const attempt = (written: string, errors = '*') =>
    `<xsl:try rollback-output="no">${written}<xsl:sequence select="1 idiv 0"/><xsl:catch errors="${errors}">caught</xsl:catch></xsl:try>`;

  it('catches an error raised before the attempt wrote anything', () => {
    const body = `<out>${attempt('')}</out>`;
    expect(transform(rootTemplate(body))).toBe('<out>caught</out>');
  });

  it('raises XTDE3530 for an error a catch names after the attempt wrote to the final result', () => {
    expect(codeOf(() => transform(rootTemplate(`<out>${attempt('<a/>')}</out>`)))).toBe('XTDE3530');
  });

  it('passes on an error none of its catches names, which an outer xsl:try catches', () => {
    const body = `<out><xsl:try>${attempt('<a/>', 'err:XPTY0004')}<xsl:catch>outer</xsl:catch></xsl:try></out>`;
    expect(transform(rootTemplate(body))).toBe('<out>outer</out>');
  });

  it("raises XTDE3530 once the attempt has written output in temporary output state, as in a variable (exemplar's choice)", () => {
    const body = `<xsl:variable name="buffered">${attempt('<a/>')}</xsl:variable><xsl:value-of select="$buffered"/>`;
    expect(codeOf(() => transform(rootTemplate(body)))).toBe('XTDE3530');
  });

  it('raises XTDE3530 to an outer xsl:try, which catches it as it can roll back what the attempt wrote', () => {
    const body = `<out><xsl:try>${attempt('<a/>')}<xsl:catch errors="err:XTDE3530"><xsl:value-of select="$err:code"/></xsl:catch></xsl:try></out>`;
    expect(transform(rootTemplate(body))).toBe('<out>err:XTDE3530</out>');
  });

  it('passes on the XTDE3530 of an inner xsl:try from an outer one that also cannot roll back its output', () => {
    const body = `<out><xsl:try rollback-output="no"><b/>${attempt('<a/>')}<xsl:catch>outer</xsl:catch></xsl:try></out>`;
    const error = errorOf(() => transform(rootTemplate(body)));
    expect(error?.code).toBe('XTDE3530');
    expect(error?.message.match(/rollback-output/g)).toHaveLength(1);
  });

  it('raises the error of an async attempt, once it has written output, as XTDE3530', async () => {
    const body = `<out><xsl:try rollback-output="no"><a/><xsl:sequence select="w:wait(1) idiv 0"/><xsl:catch>caught</xsl:catch></xsl:try></out>`;
    const run = transformWithPromises(rootTemplate(body));
    await expect(run).rejects.toMatchObject({ code: 'XTDE3530' });
  });
});
