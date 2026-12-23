import { test } from '@test/helpers/fixtures';
import { textRootTemplate } from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import type { TransformListener } from '@/index';

/** The expanded-name prefix of the standard error namespace. */
const ERROR_NAMESPACE_BRACED_URI = 'Q{http://www.w3.org/2005/xqt-errors}';

/** A listener that collects the text of each message, in the list it gives. */
function createMessageCollector(): { listener: TransformListener; texts: string[] } {
  const texts: string[] = [];
  return { listener: { message: ({ text }) => void texts.push(text) }, texts };
}

/** The compiler options that check `xsl:assert`. */
const WITH_ASSERTIONS = { enableAssertions: true };

describe('xsl:message (XSLT §23.1)', () => {
  test('gives what select gives and then what its content makes', async ({ run }) => {
    const { listener, texts } = createMessageCollector();
    const declarations = textRootTemplate(`<xsl:message select="w:wait('a')">b</xsl:message>done`);
    expect(await run(declarations, '<doc/>', { listener })).toBe('done');
    expect(texts).toEqual(['ab']);
  });

  test.for<[name: string, message: string, source: string, expected: string]>([
    ['separates adjacent values by a space', `<xsl:message select="w:wait('one'), 2"/>`, '<doc/>', 'one 2'],
    [
      'separates the values select gives from those of its content only where they are adjacent',
      `<xsl:message select="'a', 'b'">c<xsl:sequence select="1, 2"/></xsl:message>`,
      '<doc/>',
      'a bc1 2',
    ],
    ['gives the members of an array', '<xsl:message select="[1, 2], 3"/>', '<doc/>', '1 2 3'],
    [
      "gives an attribute, which a document cannot hold, as text (exemplar's choice)",
      `<xsl:message select="'x', doc/@a, doc/@b"/>`,
      '<doc a="1" b="2"/>',
      'x12',
    ],
    [
      "gives a map as text the adaptive method writes (exemplar's choice)",
      `<xsl:message select="'x', map { 'k': 1 }, 'y'"/>`,
      '<doc/>',
      'xmap{"k":1}y',
    ],
  ])("makes its text as a document's content (XSLT §5.7.1): %s", async ([_, message, source, expected], { run }) => {
    const { listener, texts } = createMessageCollector();
    expect(await run(textRootTemplate(`${message}done`), source, { listener })).toBe('done');
    expect(texts).toEqual([expected]);
  });

  test('is still given, empty, when making its content raises an error, and the run goes on', async ({ run }) => {
    const { listener, texts } = createMessageCollector();
    const declarations = textRootTemplate(`<xsl:message><xsl:value-of select="w:wait(1) idiv 0"/></xsl:message>done`);
    expect(await run(declarations, '<doc/>', { listener })).toBe('done');
    expect(texts).toEqual(['']);
  });

  test("raises XTDE0640 when its content reads a circular variable, which is the stylesheet's error", async ({
    run,
  }) => {
    const declarations = `<xsl:variable name="a" select="$b"/><xsl:variable name="b" select="$a"/>${textRootTemplate('<xsl:message select="w:wait($a)"/>done')}`;
    expect(await run.codeOf(declarations, '<doc/>')).toBe('XTDE0640');
  });

  test.for<[string, string]>([
    ['yes', 'XTMM9000'],
    ['true', 'XTMM9000'],
    ['1', 'XTMM9000'],
    [' yes ', 'XTMM9000'],
    ['no', 'done'],
    ['false', 'done'],
    ['0', 'done'],
  ])('with terminate="{%s}" as it runs gives %s', async ([terminate, expected], { run }) => {
    const declarations = textRootTemplate(`<xsl:message terminate="{'${terminate}'}">m</xsl:message>done`);
    const result = await run.codeOf(declarations);
    expect(result ?? 'done').toBe(expected);
  });

  test.for<[string, string, string]>([
    ['the code error-code names', `error-code="Q{{urn:app}}Stop"`, 'Q{urn:app}Stop'],
    ['the local name of a code in the error namespace', `error-code="err:XTDE9999"`, 'XTDE9999'],
    ['the code an error-code it computes names', `error-code="err:{'XTDE' || 9998}"`, 'XTDE9998'],
    ['XTMM9000 for an error-code that is no name', `error-code="{'1x'}"`, 'XTMM9000'],
    ['XTMM9000 for an error-code that is empty', `error-code=""`, 'XTMM9000'],
  ])('that terminates raises %s', async ([_, attribute, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(`<xsl:message terminate="yes" ${attribute}>m</xsl:message>`))).toBe(code);
  });

  test.for<[string, string, string, string]>([
    [
      "its content as a document for the value, and its text as the description (exemplar's choice)",
      '<a/>t',
      `$err:value instance of document-node(), name($err:value/*), $err:description`,
      'true a t',
    ],
    ['a description of its own when it has no text', '', `$err:description != ''`, 'true'],
    [
      "its text, with adjacent values separated by a space, as the description (exemplar's choice)",
      `<xsl:sequence select="'one', w:wait(2)"/>`,
      '$err:description',
      'one 2',
    ],
    [
      "what a document cannot hold as text in the value (exemplar's choice)",
      `<a>t</a><xsl:sequence select="map { 'k': w:wait(1) }"/>`,
      'string($err:value)',
      'tmap{"k":1}',
    ],
  ])('that terminates gives its catch %s', async ([_, content, catchSelect, expected], { run }) => {
    const body = `<xsl:try><xsl:message terminate="yes">${content}</xsl:message><xsl:catch select="${catchSelect}"/></xsl:try>`;
    expect(await run(textRootTemplate(body))).toBe(expected);
  });

  test.for<[string, string, string]>([
    ['XTSE0020 for a terminate it cannot have', '<xsl:message terminate="maybe"/>', 'XTSE0020'],
    ['XTDE0030 for a terminate it cannot have as it runs', `<xsl:message terminate="{'maybe'}"/>`, 'XTDE0030'],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body))).toBe(code);
  });
});

describe('xsl:assert (XSLT §23.2)', () => {
  test('does nothing when its test holds', async ({ run }) => {
    expect(
      await run(
        textRootTemplate('<xsl:assert test="w:wait(true())">bad</xsl:assert>done'),
        '<doc/>',
        {},
        WITH_ASSERTIONS
      )
    ).toBe('done');
  });

  test.for<[string, string, string]>([
    [
      'XTMM9001 with what its content makes',
      `<xsl:assert test="w:wait(false())">ba<xsl:value-of select="'d'"/></xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'XTMM9001 with what its select gives',
      `<xsl:assert test="false()" select="w:wait('bad')"/>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'XTMM9001 with what its select gives, then what its content makes, as xsl:message has them',
      `<xsl:assert test="false()" select="w:wait('ba')"><xsl:value-of select="'d'"/></xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'XTMM9001 with a description of its own when it has no message',
      `<xsl:assert test="()"/>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 true`,
    ],
    [
      'XTMM9001 for a test that raises a dynamic error, as for a false one',
      `<xsl:assert test="w:wait(1) idiv 0">bad</xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'XTMM9001 for a test with no effective boolean value, as for a false one',
      `<xsl:assert test="w:wait((1, 2))">bad</xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'the code error-code names for a test that raises a dynamic error',
      `<xsl:assert test="1 idiv 0" error-code="Q{{urn:app}}A">bad</xsl:assert>`,
      'Q{urn:app}A bad',
    ],
    [
      'the code error-code names',
      `<xsl:assert test="false()" error-code="Q{{urn:app}}A">bad</xsl:assert>`,
      'Q{urn:app}A bad',
    ],
    [
      'XTMM9001 with no message for content that raises a dynamic error, as xsl:message has none (§23.1)',
      `<xsl:assert test="false()" select="w:wait(1) idiv 0"/>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 true`,
    ],
    [
      'XTMM9001 for an error-code that is no name, as xsl:message falls back to its own (§23.1)',
      `<xsl:assert test="false()" error-code="{'not a name'}">bad</xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTMM9001 bad`,
    ],
    [
      'the local name of a code in the error namespace',
      `<xsl:assert test="false()" error-code="err:XTDE9999">bad</xsl:assert>`,
      `${ERROR_NAMESPACE_BRACED_URI}XTDE9999 bad`,
    ],
    [
      'the code an error-code it computes names',
      `<xsl:assert test="false()" error-code="Q{{urn:app}}{'A' || 2}">bad</xsl:assert>`,
      'Q{urn:app}A2 bad',
    ],
  ])('that fails raises %s', async ([_, assertion, expected], { run }) => {
    const catches = `<xsl:catch select="'Q{' || namespace-uri-from-QName($err:code) || '}' || local-name-from-QName($err:code), if ($err:description = 'bad') then 'bad' else $err:description != ''"/>`;
    const body = `<xsl:try>${assertion}${catches}</xsl:try>`;
    expect(await run(textRootTemplate(body), '<doc/>', {}, WITH_ASSERTIONS)).toBe(expected);
  });

  test("that fails gives its text and its content as a terminating xsl:message does (exemplar's choice)", async ({
    run,
  }) => {
    const assertion = `<xsl:assert test="false()"><xsl:sequence select="'one', w:wait(2)"/><a/></xsl:assert>`;
    const catches =
      '<xsl:catch select="$err:description, $err:value instance of document-node(), count($err:value/a)"/>';
    expect(
      await run(textRootTemplate(`<xsl:try>${assertion}${catches}</xsl:try>`), '<doc/>', {}, WITH_ASSERTIONS)
    ).toBe('one 2 true 1');
  });

  test('that fails stops the instructions after it', async ({ run }) => {
    const { listener, texts } = createMessageCollector();
    const body = `<xsl:try><xsl:assert test="w:wait(1) idiv 0">bad</xsl:assert><xsl:message>after</xsl:message><xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(await run(textRootTemplate(body), '<doc/>', { listener }, WITH_ASSERTIONS)).toBe('caught');
    expect(texts).not.toContain('after');
  });

  test("raises XTDE0640 for a test that reads a circular variable, which is the stylesheet's error, not the test's", async ({
    run,
  }) => {
    const declarations = `<xsl:variable name="a" select="$b"/><xsl:variable name="b" select="$a"/>${textRootTemplate('<xsl:assert test="w:wait($a)">bad</xsl:assert>')}`;
    expect(await run.codeOf(declarations, '<doc/>', {}, WITH_ASSERTIONS)).toBe('XTDE0640');
  });

  test('is not checked without enableAssertions, so its test is not evaluated', async ({ run }) => {
    expect(await run(textRootTemplate('<xsl:assert test="w:wait(1) idiv 0">bad</xsl:assert>done'))).toBe('done');
  });

  test.for<[string, string, string]>([
    ['XTSE0010 for an assertion with no test', '<xsl:assert/>', 'XTSE0010'],
    [
      'XPST0003 for a test that is not an expression, even when assertions are not checked',
      '<xsl:assert test="1 +"/>',
      'XPST0003',
    ],
  ])('raises %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body))).toBe(code);
  });
});
