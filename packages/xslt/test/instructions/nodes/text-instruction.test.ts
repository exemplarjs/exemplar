import { describe, expect, it } from 'vitest';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { TextInstruction } from '@/instructions/nodes/text-instruction';
import { createDynamicContext, DROPPING_OUTPUT, RecordingTemplate } from '../../helpers/expressions.ts';
import { transform } from '../../helpers/transform.ts';

/** The `disablesOutputEscaping` argument for text written escaped. */
const ESCAPED = false;

describe('xsl:text and xsl:value-of with disable-output-escaping (XSLT §26.2)', () => {
  it('writes text unescaped where it says yes, and escaped where it says no', () => {
    const declarations = `<xsl:template match="/"><e>
      <xsl:text disable-output-escaping="yes">&lt;a/&gt;</xsl:text>
      <xsl:value-of select="'&lt;b/&gt;'" disable-output-escaping="yes"/>
      <xsl:text disable-output-escaping="no">&lt;c/&gt;</xsl:text>
    </e></xsl:template>`;
    expect(transform(declarations)).toBe('<e><a/><b/>&lt;c/&gt;</e>');
  });
});

describe('xsl:text in a synchronous run', () => {
  it('asks an async template for its text synchronously', async () => {
    const template = new RecordingTemplate();
    await new TextInstruction(undefined, template, ESCAPED).run(createDynamicContext(SYNCHRONOUS), DROPPING_OUTPUT);
    expect(template.calls).toEqual(['evaluateAsString']);
  });
});
