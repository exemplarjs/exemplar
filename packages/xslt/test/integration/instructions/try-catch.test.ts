import { test } from '@test/helpers/fixtures';
import {
  createOverflowOptions,
  DEEP_EXPRESSION,
  OVERFLOW_DECLARATION,
  parse,
  stylesheet,
  textRootTemplate,
} from '@test/helpers/transform';
import { describe, expect } from 'vitest';
import { XsltCompiler } from '@/index';

/** Declarations whose template, in an `xsl:try`, runs the initial template of the stylesheet `$inner` by `fn:transform`, with more options. */
function fnTransformInTry(...options: string[]): string {
  const entries = ["'stylesheet-text': $inner", "'initial-template': xs:QName('xsl:initial-template')", ...options];
  const body = `<xsl:try select="transform(map { ${entries.join(', ')} })?output"><xsl:catch>caught</xsl:catch></xsl:try>`;
  return `<xsl:param name="inner"/>${textRootTemplate(body)}`;
}

/** An `xsl:try` that divides by zero after an async call, with the catch clauses given. */
const divisionByZeroTry = (catches: string) => `<xsl:try><xsl:value-of select="w:wait(1) idiv 0"/>${catches}</xsl:try>`;

/** A row: what it shows, a template body, and what it gives. */
type Row = [name: string, body: string, expected: string];

describe('xsl:try and xsl:catch (XSLT §8.3)', () => {
  test.for<Row>([
    [
      'give what the tried content gives when it raises no error',
      '<xsl:try><xsl:value-of select="w:wait(1)"/><xsl:catch>caught</xsl:catch></xsl:try>',
      '1',
    ],
    [
      'give what select gives when it raises no error',
      '<xsl:try select="w:wait(2)"><xsl:catch>caught</xsl:catch></xsl:try>',
      '2',
    ],
    [
      'run the first catch whose errors match the code',
      divisionByZeroTry(
        '<xsl:catch errors="err:XTDE0000">no</xsl:catch><xsl:catch errors="err:FOAR0001">yes</xsl:catch><xsl:catch>no</xsl:catch>'
      ),
      'yes',
    ],
    [
      'match the codes of a namespace by prefix:*',
      divisionByZeroTry('<xsl:catch errors="err:*">yes</xsl:catch>'),
      'yes',
    ],
    [
      'match the codes of a local name by *:name',
      divisionByZeroTry('<xsl:catch errors="*:FOAR0001">yes</xsl:catch>'),
      'yes',
    ],
    [
      'match by expanded name, and by several names',
      divisionByZeroTry('<xsl:catch errors="Q{urn:x}y Q{http://www.w3.org/2005/xqt-errors}FOAR0001">yes</xsl:catch>'),
      'yes',
    ],
    [
      'give the catch the code, description and location of the error',
      divisionByZeroTry(
        '<xsl:catch select="local-name-from-QName($err:code), $err:description != \'\', $err:line-number gt 0, $err:column-number gt 0, empty($err:value)"/>'
      ),
      'FOAR0001 true true true true',
    ],
    [
      'give the catch the value error() gives',
      `<xsl:try><xsl:sequence select="error(QName('urn:app', 'E'), 'm', w:wait('v'))"/><xsl:catch select="$err:value, $err:description, namespace-uri-from-QName($err:code)"/></xsl:try>`,
      'v m urn:app',
    ],
    [
      'catch an error raised in a catch only in an outer try',
      `<xsl:try>${divisionByZeroTry("<xsl:catch><xsl:sequence select=\"error(QName('urn:app', 'Inner'))\"/></xsl:catch>")}<xsl:catch select="local-name-from-QName($err:code)"/></xsl:try>`,
      'Inner',
    ],
    [
      'catch the error of a terminating message',
      `<xsl:try><xsl:message terminate="yes" error-code="Q{{urn:app}}Stop">m</xsl:message><xsl:catch select="local-name-from-QName($err:code)"/></xsl:try>`,
      'Stop',
    ],
  ])('%s', async ([_, body, expected], { run }) => {
    expect(await run(textRootTemplate(body))).toBe(expected);
  });

  test('pass on an error no catch matches', async ({ run }) => {
    const declarations = textRootTemplate(divisionByZeroTry('<xsl:catch errors="err:XTDE0000">no</xsl:catch>'));
    expect(await run.codeOf(declarations)).toBe('FOAR0001');
  });

  test.for<[string, string]>([
    [
      'a local variable declared',
      textRootTemplate(
        '<xsl:variable name="v" select="w:wait(1) idiv 0"/><xsl:try><xsl:value-of select="$v"/><xsl:catch>caught</xsl:catch></xsl:try>'
      ),
    ],
    [
      'a global variable declared',
      `<xsl:variable name="v" select="1 idiv 0"/>${textRootTemplate('<xsl:try><xsl:value-of select="w:wait($v)"/><xsl:catch>caught</xsl:catch></xsl:try>')}`,
    ],
  ])('pass on the error of %s outside the try that the try reads (§8.3)', async ([_, declarations], { run }) => {
    expect(await run.codeOf(declarations)).toBe('FOAR0001');
  });

  test.for<[string, string, string]>([
    ['XTSE0010 for a try with no catch', '<xsl:try select="1"/>', 'XTSE0010'],
    ['XTSE3140 for a try with both select and content', '<xsl:try select="1">x<xsl:catch/></xsl:try>', 'XTSE3140'],
    [
      'XTSE3150 for a catch with both select and content',
      '<xsl:try select="1"><xsl:catch select="2">x</xsl:catch></xsl:try>',
      'XTSE3150',
    ],
    [
      'XTSE0020 for errors that are not name tests',
      divisionByZeroTry('<xsl:catch errors="1x">no</xsl:catch>'),
      'XTSE0020',
    ],
  ])('raise %s', async ([_, body, code], { run }) => {
    expect(await run.codeOf(textRootTemplate(body))).toBe(code);
  });
});

describe('xsl:try with rollback-output="no" (XSLT §8.3.1)', () => {
  /** An attempt that writes what is given, then raises an error, with a catch that writes `caught`. */
  const attempt = (written: string) =>
    `<xsl:try rollback-output="no">${written}<xsl:sequence select="w:wait(1) idiv 0"/><xsl:catch>caught</xsl:catch></xsl:try>`;

  test('catches an error raised before the attempt wrote anything', async ({ run }) => {
    const declarations = textRootTemplate(attempt(''));
    expect(await run(declarations)).toBe('caught');
  });

  test.for<[string, string]>([
    ['an outer xsl:try', `<xsl:try>${attempt('<a/>')}<xsl:catch>outer</xsl:catch></xsl:try>`],
    [
      'an outer xsl:try around a function call',
      `<xsl:try><xsl:sequence select="f:attempt()"/><xsl:catch>outer</xsl:catch></xsl:try>`,
    ],
  ])('raises XTDE3530 after the attempt wrote output, which %s catches', async ([_, body], { run }) => {
    const declarations = `<xsl:function name="f:attempt">${attempt('<a/>')}</xsl:function>${textRootTemplate(body)}`;
    expect(await run(declarations)).toBe('outer');
  });

  test('raises the original error, not XTDE3530, when none of its catches names it', async ({ run }) => {
    const body = `<xsl:try rollback-output="no"><a/><xsl:sequence select="w:wait(1) idiv 0"/><xsl:catch errors="err:XTDE0640">caught</xsl:catch></xsl:try>`;
    expect(await run.codeOf(textRootTemplate(body))).toBe('FOAR0001');
  });
});

describe('xsl:try around calls nested deeper than the stack allows', () => {
  /** A stylesheet whose initial template holds an expression nested deeper than the stack allows. */
  const DEEP_STYLESHEET = stylesheet(
    `<xsl:template name="xsl:initial-template"><xsl:sequence select="${DEEP_EXPRESSION}"/></xsl:template>`
  );

  test('does not catch the error, which ends the run', async ({ run }) => {
    const declarations = `${OVERFLOW_DECLARATION}
      ${textRootTemplate('<xsl:try><xsl:value-of select="f:overflow()"/><xsl:catch>caught</xsl:catch></xsl:try>')}`;
    expect(await run.codeOf(declarations, '<doc/>', createOverflowOptions())).toBe('STACK_OVERFLOW');
  });

  test('does not catch the error from a run fn:transform starts', async ({ run }) => {
    const inner = stylesheet(
      '<xsl:param name="p"/><xsl:template name="xsl:initial-template"><xsl:value-of select="$p()"/></xsl:template>'
    );
    const declarations = fnTransformInTry("'stylesheet-params': map { QName('', 'p'): f:overflow#0 }");
    const options = { ...createOverflowOptions(), parameters: { inner } };
    expect(await run.codeOf(OVERFLOW_DECLARATION + declarations, '<doc/>', options)).toBe('STACK_OVERFLOW');
  });

  test('does not catch the error from compiling a stylesheet fn:transform is given', async ({ run }) => {
    const options = { parameters: { inner: DEEP_STYLESHEET } };
    expect(await run.codeOf(fnTransformInTry(), '<doc/>', options)).toBe('STACK_OVERFLOW');
  });

  test('does not catch the error from a run an external function starts', async ({ run }) => {
    const compileDeepStylesheet = () => {
      new XsltCompiler().compile(DEEP_STYLESHEET);
      return [];
    };
    const declarations = `<xsl:function name="f:compile" exemplar:external="yes"/>
      ${textRootTemplate('<xsl:try><xsl:sequence select="f:compile()"/><xsl:catch>caught</xsl:catch></xsl:try>')}`;
    const options = { externalFunctions: { 'Q{urn:f}compile': compileDeepStylesheet } };
    expect(await run.codeOf(declarations, '<doc/>', options)).toBe('STACK_OVERFLOW');
  });

  test('does not catch the error from compiling an expression xsl:evaluate is given', async ({ run }) => {
    const body = `<xsl:try><xsl:evaluate xpath="'${DEEP_EXPRESSION}'"/><xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(await run.codeOf(textRootTemplate(body))).toBe('STACK_OVERFLOW');
  });
});

describe('xsl:try around content at the top of a final result (XSLT §2.3.6, §8.3)', () => {
  /** A template for the document whose body is a try of `tried`, which a catch would replace with `caught`. */
  const tryTemplate = (tried: string) =>
    `<xsl:template match="/"><xsl:try>${tried}<xsl:catch>caught</xsl:catch></xsl:try></xsl:template>`;

  test.for<[string, string]>([
    ['an attribute', '<xsl:attribute name="a" select="w:wait(1)"/>'],
    ['a function item', '<xsl:sequence select="w:wait(abs#1)"/>'],
    [
      'an attribute at the top of a secondary result',
      '<xsl:result-document href="r.xml"><xsl:attribute name="a"/></xsl:result-document>',
    ],
  ])('does not catch SENR0001 for %s, an error of serializing the result', async ([_, tried], { run }) => {
    expect(await run.codeOf(tryTemplate(tried))).toBe('SENR0001');
  });

  test('catches SENR0001 from fn:serialize, an error of the expression it tries', async ({ run }) => {
    const body = `<xsl:variable name="a" as="attribute()"><xsl:attribute name="a">1</xsl:attribute></xsl:variable>
      <xsl:try select="serialize($a)"><xsl:catch>caught</xsl:catch></xsl:try>`;
    expect(await run(textRootTemplate(body))).toBe('caught');
  });

  test('catches SENR0001 from a run fn:transform starts and serializes, an error of the call it tries', async ({
    run,
  }) => {
    const inner = stylesheet('<xsl:template name="xsl:initial-template"><xsl:attribute name="a"/></xsl:template>');
    const declarations = fnTransformInTry("'delivery-format': 'serialized'");
    expect(await run(declarations, '<doc/>', { parameters: { inner } })).toBe('caught');
  });

  test("gives the run's caller the error with no cause", () => {
    const executable = new XsltCompiler().compile(stylesheet(tryTemplate('<xsl:attribute name="a"/>')));
    const transformDocument = () => executable.transform(parse('<doc/>'));
    expect(transformDocument).toThrow(expect.objectContaining({ code: 'SENR0001' }));
    expect(transformDocument).toThrow(expect.not.objectContaining({ cause: expect.anything() }));
  });
});

describe('xsl:try around content its element cannot take (XSLT §5.7.1, §8.3.1)', () => {
  /** A template for the document that writes an element `out`, with `before` in it and then a try of `tried`. */
  const tryInElementTemplate = (
    before: string,
    tried: string
  ) => `<xsl:template match="/"><out>${before}<xsl:try>${tried}
    <xsl:catch errors="*">caught <xsl:value-of select="local-name-from-QName($err:code)"/></xsl:catch></xsl:try></out></xsl:template>`;

  test.for<[string, string, string, string]>([
    [
      'an attribute after the children of its element',
      '<child/>',
      '<xsl:attribute name="a" select="w:wait(1)"/>',
      '<out><child/>caught XTDE0410</out>',
    ],
    [
      'text before the attribute in what it tried',
      '',
      '<xsl:text>x</xsl:text><xsl:attribute name="a">1</xsl:attribute>',
      '<out>caught XTDE0410</out>',
    ],
    [
      'an element before the attribute in what it tried',
      '',
      '<c/><xsl:attribute name="a">1</xsl:attribute>',
      '<out>caught XTDE0410</out>',
    ],
    ['a function item in what it tried', '', '<xsl:sequence select="w:wait(abs#1)"/>', '<out>caught XTDE0450</out>'],
    [
      'a namespace binding a prefix its element binds to another namespace',
      '<xsl:namespace name="p">urn:a</xsl:namespace>',
      '<xsl:namespace name="p" select="w:wait(\'urn:b\')"/>',
      '<out xmlns:p="urn:a">caught XTDE0430</out>',
    ],
    [
      'two namespaces in what it tried binding one prefix to two namespaces',
      '',
      '<xsl:namespace name="p">urn:a</xsl:namespace><xsl:namespace name="p">urn:b</xsl:namespace>',
      '<out>caught XTDE0430</out>',
    ],
    [
      'a default namespace for an element in no namespace',
      '',
      '<xsl:namespace name="" select="w:wait(\'urn:a\')"/>',
      '<out>caught XTDE0440</out>',
    ],
  ])('catches the error of %s, adding nothing of what it tried', async ([_, before, tried, expected], { run }) => {
    expect(await run(tryInElementTemplate(before, tried))).toBe(expected);
  });

  test.for<[string, string, string]>([
    [
      'adds an attribute that follows only a zero-length text node',
      `<xsl:value-of select="''"/><xsl:attribute name="a">1</xsl:attribute>`,
      '<out a="1"/>',
    ],
    [
      'adds an attribute that follows only an empty document',
      '<xsl:document/><xsl:attribute name="a">1</xsl:attribute>',
      '<out a="1"/>',
    ],
    [
      'adds the attribute when the element has no children yet',
      '<xsl:attribute name="a" select="w:wait(1)"/>',
      '<out a="1"/>',
    ],
  ])('%s', async ([_, tried, expected], { run }) => {
    expect(await run(tryInElementTemplate('', tried))).toBe(expected);
  });

  test('catches XTDE0430 for a namespace that rebinds a prefix its element already binds, to the same URI as its parent', async ({
    run,
  }) => {
    const declarations = `<xsl:template match="/"><out xmlns:p="urn:a"><in><xsl:namespace name="p">urn:a</xsl:namespace>
      <xsl:try><xsl:namespace name="p" select="w:wait('urn:b')"/><xsl:catch errors="*">caught <xsl:value-of select="local-name-from-QName($err:code)"/></xsl:catch></xsl:try></in></out></xsl:template>`;
    expect(await run(declarations)).toBe('<out xmlns:p="urn:a"><in>caught XTDE0430</in></out>');
  });

  test('adds the namespace each element is given, whatever namespaces another element was given', async ({ run }) => {
    const namespaceTry = (uri: string) =>
      `<xsl:try><xsl:namespace name="p" select="w:wait('${uri}')"/><xsl:catch>caught</xsl:catch></xsl:try>`;
    const declarations = `<xsl:template match="/"><out><a>${namespaceTry('urn:a')}</a><b>${namespaceTry('urn:b')}</b></out></xsl:template>`;
    expect(await run(declarations)).toBe('<out><a xmlns:p="urn:a"/><b xmlns:p="urn:b"/></out>');
  });

  test('catches the error of an attribute in an array, which is added as its members are', async ({ run }) => {
    const declarations = `<xsl:template match="/"><xsl:variable name="held" as="attribute()"><xsl:attribute name="a">1</xsl:attribute></xsl:variable>
      <out><child/><xsl:try><xsl:sequence select="[$held]"/><xsl:catch errors="*">caught</xsl:catch></xsl:try></out></xsl:template>`;
    expect(await run(declarations)).toBe('<out><child/>caught</out>');
  });

  test('adds a function item and an attribute it tried to a sequence without error', async ({ run }) => {
    const declarations =
      textRootTemplate(`<xsl:variable name="items" as="item()*"><xsl:sequence select="1"/><xsl:try><xsl:sequence select="w:wait(abs#1)"/><xsl:attribute name="a"/><xsl:catch>caught</xsl:catch></xsl:try></xsl:variable>
      <xsl:value-of select="count($items), $items[2] instance of function(*), $items[3] instance of attribute()"/>`);
    expect(await run(declarations)).toBe('3 true true');
  });
});
