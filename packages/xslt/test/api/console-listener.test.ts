import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type TransformOptions, XsltCompiler } from '@/index';
import {
  codeOf,
  codeOfAsync,
  compileCodeOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
} from '../helpers/transform.ts';

/** What is written to the console during a test, each as `method: text`. */
let written: string[];

beforeEach(() => {
  written = [];
  for (const method of ['log', 'warn', 'error'] as const)
    vi.spyOn(console, method).mockImplementation((text: string) => void written.push(`${method}: ${text}`));
});

afterEach(() => void vi.restoreAllMocks());

/** Runs a stylesheet of declarations over a document whose element has two `b` children. */
const run = (declarations: string, options?: TransformOptions): string =>
  transform(declarations, '<a><b/><b/></a>', options);

/** Declarations that send a message and raise a warning, for a rule another of the same precedence hides. */
const MESSAGE_AND_WARNING_DECLARATIONS = `<xsl:mode warning-on-multiple-match="yes" on-no-match="shallow-skip"/>
  <xsl:template match="a"><xsl:message select="'hello'"/><xsl:apply-templates/></xsl:template>
  <xsl:template match="b">1</xsl:template><xsl:template match="b">2</xsl:template>`;

/** What `MESSAGE_AND_WARNING_DECLARATIONS` writes to the console. */
const MESSAGE_AND_WARNING_LOG = [
  'log: hello',
  'warn: XTDE0540: More than one template rule in mode #unnamed matches the element b; the last declared is used',
];

/** A rule for the document that fails. */
const FAILING_RULE = rootTemplate('<xsl:sequence select="1 div 0"/>');

describe('a run given no listener', () => {
  it('writes its messages with console.log and its warnings with console.warn', () => {
    run(MESSAGE_AND_WARNING_DECLARATIONS);
    expect(written).toEqual(MESSAGE_AND_WARNING_LOG);
  });

  it('writes the error that ends it with console.error, as well as raising it', async () => {
    const executable = new XsltCompiler().compile(stylesheet(FAILING_RULE));
    expect(codeOf(() => executable.transform(parse('<a/>')))).toBe('FOAR0001');
    expect(await codeOfAsync(() => executable.transformAsync(parse('<a/>')))).toBe('FOAR0001');
    expect(codeOf(() => executable.callFunction('Q{urn:f}none'))).toBe('XTDE0041');
    expect(written).toEqual([
      expect.stringMatching(/^error: FOAR0001: .* at line \d+/),
      expect.stringMatching(/^error: FOAR0001: .* at line \d+/),
      'error: XTDE0041: The stylesheet has no function Q{urn:f}none of 0 arguments',
    ]);
  });
});

describe('a run given a listener', () => {
  it('writes nothing to the console, whichever methods the listener has', () => {
    run(MESSAGE_AND_WARNING_DECLARATIONS, { listener: {} });
    expect(codeOf(() => run(FAILING_RULE, { listener: {} }))).toBe('FOAR0001');
    expect(written).toEqual([]);
  });
});

describe('a compiler', () => {
  it('writes a static error with console.error when it is given no listener, and not when it is given one', () => {
    expect(compileCodeOf('<xsl:template/>')).toBe('XTSE0500');
    expect(written).toEqual([expect.stringMatching(/^error: XTSE0500: .* at line \d+/)]);
    expect(codeOf(() => new XsltCompiler({ listener: {} }).compile(stylesheet('<xsl:template/>')))).toBe('XTSE0500');
    expect(written).toHaveLength(1);
  });
});

describe('a run fn:transform starts', () => {
  /** A stylesheet that runs the one given as its parameter `inner`, writing `caught` for an error. */
  const FN_TRANSFORM_CALLER =
    '<xsl:param name="inner"/>' +
    rootTemplate(`<xsl:try>
      <xsl:sequence select="transform(map { 'stylesheet-text': $inner, 'source-node': . })?output"/>
      <xsl:catch>caught</xsl:catch></xsl:try>`);

  it('writes its messages and warnings once each, as part of the run that calls it', () => {
    run(FN_TRANSFORM_CALLER, { parameters: { inner: stylesheet(MESSAGE_AND_WARNING_DECLARATIONS) } });
    expect(written).toEqual(MESSAGE_AND_WARNING_LOG);
  });

  it('writes no error the calling stylesheet catches, whether static or dynamic', () => {
    for (const inner of ['<xsl:template/>', FAILING_RULE])
      expect(run(FN_TRANSFORM_CALLER, { parameters: { inner: stylesheet(inner) } })).toBe('caught');
    expect(written).toEqual([]);
  });
});
