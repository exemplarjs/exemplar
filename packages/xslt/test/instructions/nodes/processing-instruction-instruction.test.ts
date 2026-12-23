import { describe, expect, it } from 'vitest';
import { codeOf, rootTemplate, transform } from '../../helpers/transform.ts';

describe('xsl:processing-instruction (XSLT §11.6)', () => {
  it('trims its name, drops the leading space of its content, and puts a space in ?>', () => {
    expect(
      transform(rootTemplate(`<xsl:processing-instruction name="{' p '}">  a?>b </xsl:processing-instruction>`))
    ).toBe('<?p a? >b ?>');
  });

  it('raises XTDE0890 for a name that is no NCName, or is xml in any case', () => {
    expect(codeOf(() => transform(rootTemplate(`<xsl:processing-instruction name="{'p:q'}"/>`)))).toBe('XTDE0890');
    expect(codeOf(() => transform(rootTemplate(`<xsl:processing-instruction name="{'XmL'}"/>`)))).toBe('XTDE0890');
    expect(transform(rootTemplate(`<xsl:processing-instruction name="{'xml-stylesheet'}"/>`))).toBe(
      '<?xml-stylesheet?>'
    );
  });
});
