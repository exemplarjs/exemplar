import { describe, expect, it } from 'vitest';
import { Axis, type XdmNode } from '@exemplarjs/xdm';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { XsltCompiler } from '@/index';
import { type LoadedModule, StylesheetLoader } from '@/stylesheet/loader';
import { parseValueTemplate, splitExpandedKey, standardAttributesInScope } from '@/stylesheet/syntax';
import { parse, stylesheet, transform } from '../helpers/transform.ts';

/** A stylesheet with a named template `t` and a stylesheet parameter `p`. */
const EXECUTABLE = new XsltCompiler().compile(
  stylesheet('<xsl:param name="p"/><xsl:template name="t">t</xsl:template><xsl:template match="/">r</xsl:template>')
);

describe('names the options give', () => {
  it('raise InvalidArgumentError for one that is no name, or one with a prefix', () => {
    expect(() => EXECUTABLE.callTemplate('Q{urn:x}not a name!')).toThrow(InvalidArgumentError);
    expect(() => EXECUTABLE.callTemplate('not a name')).toThrow(InvalidArgumentError);
    expect(() => EXECUTABLE.transform(parse('<a/>'), { parameters: { 'x:p': 1 } })).toThrow(InvalidArgumentError);
  });

  it('take a name with no prefix in no namespace, and Q{uri}local in one', () => {
    expect(EXECUTABLE.callTemplate('t').length).toBe(1);
    expect(EXECUTABLE.callTemplate('Q{}t').length).toBe(1);
  });
});

describe('value templates (XSLT §5.6.1)', () => {
  it('end an expression at the brace after a comment, counting the comments inside it (XPath §2.6)', () => {
    const template = '{1 (: a (: b :) } :)}x';
    expect(parseValueTemplate(template)).toEqual([{ expression: '1 (: a (: b :) } :)', start: 1 }, 'x']);
  });

  it('read no comment end in the colon of its start, so that (:) does not end, and (::) does (XPath §2.6)', () => {
    expect(typeof parseValueTemplate('{(:)}')).toBe('string');
    expect(parseValueTemplate('{1 (::)}x')).toEqual([{ expression: '1 (::)', start: 1 }, 'x']);
  });
});

describe('value templates: braces, literals and empty parts (XSLT §5.6)', () => {
  it('end an expression at the brace that matches its opening one, so a map constructor may end it', () => {
    expect(parseValueTemplate('{map{1:map{2:3}}}}}x')).toEqual([{ expression: 'map{1:map{2:3}}', start: 1 }, '}x']);
  });

  it('read braces inside a string literal as text of the expression', () => {
    expect(parseValueTemplate("a{'}{'}")).toEqual(['a', { expression: "'}{'", start: 2 }]);
  });

  it('give the error message for a { with no matching }, even inside an unterminated literal (XTSE0350)', () => {
    expect(parseValueTemplate('{1 + (2')).toBe('A { in a value template has no matching }');
    expect(parseValueTemplate("{'}")).toBe('A { in a value template has no matching }');
  });

  it('give the error message for a lone } in a fixed part (XTSE0370)', () => {
    expect(parseValueTemplate('a}b')).toBe('A } in a value template must be written }}');
  });

  it('drop an expression of only whitespace and comments', () => {
    expect(parseValueTemplate('a{ (: c :) }b{}')).toEqual(['a', 'b']);
  });
});

describe('expanded keys', () => {
  it('split Q{uri}local, and give undefined for a lexical QName or a plain name', () => {
    expect(splitExpandedKey('Q{urn:x}local')).toEqual({ namespaceURI: 'urn:x', localName: 'local' });
    expect(splitExpandedKey('p:local')).toBe(undefined);
    expect(splitExpandedKey('local')).toBe(undefined);
  });
});

describe('standard attributes (XSLT §3.4)', () => {
  /** The element `out` of a template in a stylesheet, read from text. */
  const literalElement = (template: string): XdmNode => {
    const { document } = new StylesheetLoader(undefined).load(stylesheet(template), SYNCHRONOUS) as LoadedModule;
    return [...document.axis(Axis.DESCENDANT)].find((node) => node.localName === 'out') as XdmNode;
  };

  it('are found on the nearest element around that has one: unprefixed on XSLT elements, xsl: on others', () => {
    const element = literalElement('<xsl:template name="t" expand-text="yes"><out/></xsl:template>');
    expect(standardAttributesInScope(element, 'expand-text')[0]?.element.localName).toBe('template');
    expect(standardAttributesInScope(element, 'default-mode')).toEqual([]);
  });
});

describe('extension instructions (XSLT §24.2)', () => {
  it('are elements of a namespace extension-element-prefixes names, which run their fallback when unknown', () => {
    const template = `<xsl:template match="/"><f:ext xsl:extension-element-prefixes="f"><xsl:fallback>fell back</xsl:fallback></f:ext></xsl:template>`;
    expect(transform(template)).toBe('fell back');
  });

  it('are only elements of the namespaces extension-element-prefixes names, so an element of another namespace is a literal result element', () => {
    const template = '<xsl:template match="/" extension-element-prefixes="exemplar"><f:out/></xsl:template>';
    expect(transform(template)).toBe('<f:out xmlns:f="urn:f"/>');
  });

  it('may be of the default namespace, named as #default', () => {
    const template = `<xsl:template match="/" xmlns="urn:d" extension-element-prefixes="#default"><ext><xsl:fallback>fell back</xsl:fallback></ext></xsl:template>`;
    expect(transform(template)).toBe('fell back');
  });
});
