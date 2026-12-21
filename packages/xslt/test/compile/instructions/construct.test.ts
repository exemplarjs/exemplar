import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import {
  BASE_URI,
  codeOf,
  compileCodeOf,
  compileErrorOf,
  lineOf,
  parse,
  rootTemplate,
  stylesheet,
  transform,
} from '../../helpers/transform.ts';

/** A source whose element has an attribute, text, a comment and a processing instruction. */
const SOURCE = '<a id="1">t<!--c--><?p d?></a>';

describe('xsl:copy (XSLT §11.9.1)', () => {
  it('makes a new node of each kind that has no content, with no parent', () => {
    const declarations = `<xsl:template match="/">
      <xsl:for-each select="a/@id, a/text(), a/comment(), a/processing-instruction()">
        <xsl:variable name="copy" as="node()"><xsl:copy select="."/></xsl:variable>
        <xsl:value-of select="name(.), $copy is ., exists($copy/..), string($copy) = string(.)"/>,</xsl:for-each>
    </xsl:template>`;
    expect(transform(declarations, SOURCE)).toBe(
      'id false false true, false false true, false false true,p false false true,'
    );
  });

  it('makes a new namespace node, with no parent', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="original" select="a/namespace::p"/>
      <xsl:variable name="copy" as="node()"><xsl:copy select="$original"/></xsl:variable>
      <xsl:value-of select="name($copy), string($copy), $copy is $original, exists($copy/..)"/>
    </xsl:template>`;
    expect(transform(declarations, '<a xmlns:p="urn:p"/>')).toBe('p urn:p false false');
  });
});

describe('xsl:copy-of (XSLT §11.9.2)', () => {
  it('copies a text node with no text as a text node', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="empty" as="text()"><xsl:value-of select="''"/></xsl:variable>
      <xsl:variable name="copy" as="item()*"><xsl:copy-of select="$empty"/></xsl:variable>
      <xsl:value-of select="count($copy), $copy instance of text(), string-length($copy), $copy is $empty"/>
    </xsl:template>`;
    expect(transform(declarations)).toBe('1 true 0 false');
  });
});

describe('xsl:element (XSLT §11.2)', () => {
  it('locates the error a constant name raises while compiling at the instruction', () => {
    const declarations = rootTemplate('<xsl:element name="1x"/>');
    const error = compileErrorOf(declarations);
    expect(error?.code).toBe('XTDE0820');
    expect(error?.location?.line).toBe(lineOf(declarations, 'name="1x"'));
  });
});

describe('xsl:attribute named xml:id (XSLT §11.3)', () => {
  it('normalizes the space in its value, by whatever prefix it is named', () => {
    const declarations = `<xsl:template match="/"><a><xsl:attribute name="xml:id"> x  y </xsl:attribute></a>
      <b><xsl:attribute name="p:id" namespace="http://www.w3.org/XML/1998/namespace"> z </xsl:attribute></b></xsl:template>`;
    expect(transform(declarations)).toBe('<a xml:id="x y"/><b xml:id="z"/>');
  });

  it('normalizes the space in its value when its name is computed', () => {
    const declarations = `<xsl:template match="/"><a><xsl:attribute name="{'xml:id'}"> x  y </xsl:attribute></a></xsl:template>`;
    expect(transform(declarations)).toBe('<a xml:id="x y"/>');
  });
});

describe('literal result elements inside one with xsl:inherit-namespaces="no"', () => {
  it('declare the namespaces in scope for them that the outer one does not pass on', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="v"><a xmlns:p="urn:p" xsl:inherit-namespaces="no"><b/></a></xsl:variable>
      <xsl:value-of select="sort($v/a/b/in-scope-prefixes(.))" separator=","/></xsl:template>`;
    expect(transform(declarations)).toBe('p,xml');
  });
});

describe('sequence constructors with xsl:on-empty', () => {
  it('give the nodes they make the base URI of the stylesheet', () => {
    const declarations = `<xsl:template match="/">
      <xsl:variable name="v" as="element()*"><xsl:element name="x"/><xsl:on-empty><y/></xsl:on-empty></xsl:variable>
      <xsl:value-of select="base-uri($v)"/></xsl:template>`;
    const executable = new XsltCompiler().compile({ text: stylesheet(declarations), systemId: `${BASE_URI}s.xsl` });
    expect(executable.transform(parse('<doc/>'))).toBe(`${BASE_URI}s.xsl`);
  });
});

/** The prefixes in scope, in order, for the last element a template makes, with the namespace aliases given. */
function prefixesOf(element: string, aliases = ''): string {
  return transform(`${aliases}<xsl:template match="/"><xsl:variable name="tree">${element}</xsl:variable>
    <xsl:value-of select="sort(in-scope-prefixes(($tree//*)[last()]))"/></xsl:template>`);
}

describe('the namespaces a literal result element copies (XSLT §11.1.3)', () => {
  it('leave out those exclude-result-prefixes names on it or outside it, by prefix, #default or #all', () => {
    expect(prefixesOf('<r xmlns:p="urn:p" xmlns:q="urn:q" xsl:exclude-result-prefixes="p"/>')).toBe('q xml');
    expect(prefixesOf('<q:r xmlns="urn:d" xmlns:q="urn:q" xsl:exclude-result-prefixes="#default"/>')).toBe('q xml');
    expect(prefixesOf('<r xmlns:p="urn:p" xmlns:q="urn:q" xsl:exclude-result-prefixes="#all"/>')).toBe('xml');
    expect(prefixesOf('<o xmlns:p="urn:p" xsl:exclude-result-prefixes="p"><r xmlns:s="urn:s"/></o>')).toBe('s xml');
  });

  it('leave out those extension-element-prefixes names', () => {
    expect(prefixesOf('<r xmlns:p="urn:p" xsl:extension-element-prefixes="p"/>')).toBe('xml');
  });
});

describe('xsl:namespace-alias (XSLT §11.1.4)', () => {
  /** An alias of the namespace `urn:a` for `urn:b`. */
  const ALIAS = '<xsl:namespace-alias stylesheet-prefix="a" result-prefix="b" xmlns:a="urn:a" xmlns:b="urn:b"/>';

  it('puts elements and prefixed attributes in the target namespace, and leaves unprefixed attributes alone', () => {
    const declarations = `${ALIAS}<xsl:template match="/" xmlns:a="urn:a"><a:x a:y="1" z="2"/></xsl:template>`;
    expect(transform(declarations)).toBe('<b:x xmlns:b="urn:b" b:y="1" z="2"/>');
  });

  it('copies a target namespace node though it is excluded', () => {
    const element = '<r xmlns:b="urn:b" xsl:exclude-result-prefixes="b"/>';
    expect(prefixesOf(element, ALIAS)).toBe('b xml');
  });

  it("copies a namespace node whose value is a literal namespace URI, with the result namespace (exemplar's choice)", () => {
    expect(prefixesOf('<r xmlns:c="urn:a"/>', ALIAS)).toBe('b xml');
  });
});

describe('use-attribute-sets (XSLT §10.2.1)', () => {
  it('raises XTSE0710 for a token that is no name, or names no attribute set', () => {
    const bodies = [
      '<r xsl:use-attribute-sets="1x"/>',
      '<r xsl:use-attribute-sets="none"/>',
      '<xsl:element name="r" use-attribute-sets="none"/>',
      '<xsl:copy use-attribute-sets="none"/>',
    ];
    expect(bodies.map((body) => compileCodeOf(rootTemplate(body)))).toEqual(bodies.map(() => 'XTSE0710'));
  });
});

describe('text in a sequence constructor (XSLT §5.7)', () => {
  it('is a text value template only where expand-text says yes', () => {
    expect(transform(rootTemplate('<xsl:text>{1 + 1}</xsl:text>'))).toBe('{1 + 1}');
    expect(transform('<xsl:template match="/" expand-text="yes"><r>{1 + 1}</r></xsl:template>')).toBe('<r>2</r>');
  });
});

describe('xsl:value-of (XSLT §11.4.3)', () => {
  it('writes only the first item it selects with XSLT 1.0 behavior, unless it has a separator', () => {
    expect(transform(rootTemplate('<xsl:value-of version="1.0" select="1, 2"/>'))).toBe('1');
    expect(transform(rootTemplate('<xsl:value-of version="1.0" select="1, 2" separator="-"/>'))).toBe('1-2');
  });

  it('joins the items of its content with no separator, and those of select with a space', () => {
    expect(transform(rootTemplate('<xsl:value-of><xsl:sequence select="1, 2"/></xsl:value-of>'))).toBe('12');
    expect(transform(rootTemplate('<xsl:value-of select="1, 2"/>'))).toBe('1 2');
  });
});

describe('xsl:comment and xsl:processing-instruction (XSLT §11.6, §11.8)', () => {
  it('join the items of their content with a space', () => {
    const body = `<xsl:comment><xsl:sequence select="1, 2"/></xsl:comment>
      <xsl:processing-instruction name="pi"><xsl:sequence select="1, 2"/></xsl:processing-instruction>`;
    expect(transform(rootTemplate(body))).toBe('<!--1 2--><?pi 1 2?>');
  });
});

describe('xsl:namespace (XSLT §11.7)', () => {
  it('raises XTDE0925 as it runs for a constant prefix and URI that cannot go together', () => {
    const declarations = rootTemplate('<e><xsl:namespace name="xml">urn:x</xsl:namespace></e>');
    expect(compileCodeOf(declarations)).toBe(undefined);
    expect(codeOf(() => transform(declarations))).toBe('XTDE0925');
  });

  it('raises no XTDE0925 where it is never evaluated (XSLT §2.14)', () => {
    const body = '<xsl:if test="false()"><e><xsl:namespace name="xml">urn:x</xsl:namespace></e></xsl:if>ok';
    expect(transform(rootTemplate(body))).toBe('ok');
  });

  it('raises no XTDE0920 or XTDE0890 for a constant name where it is never evaluated (XSLT §2.14)', () => {
    const body = `<xsl:if test="false()"><e><xsl:namespace name="xmlns">urn:x</xsl:namespace></e>
      <xsl:processing-instruction name="xml"/></xsl:if>ok`;
    expect(transform(rootTemplate(body))).toBe('ok');
  });
});
