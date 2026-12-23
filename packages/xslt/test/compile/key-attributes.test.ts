import { describe, expect, it } from 'vitest';
import { parseXPath } from '@exemplarjs/xpath/internal';
import { keyReadsOf } from '@/compile/key-attributes';
import { transform } from '../helpers/transform.ts';

/** The namespaces in scope for the predicates: `p` and `fn` bound, `xml` left to the processor. */
const NAMESPACES: ReadonlyMap<string, string> = new Map([
  ['p', 'urn:p'],
  ['fn', 'http://www.w3.org/2005/xpath-functions'],
]);

/** What a predicate reads of its element as `prefix:local` names, with `name` when it reads the name; undefined when it reads more. */
function readsOf(predicate: string): string[] | undefined {
  const reads = keyReadsOf(parseXPath(predicate), NAMESPACES);
  if (reads === undefined) return undefined;
  const names = reads.attributes.map(({ namespaceURI, localName }) => `{${namespaceURI}}${localName}`);
  return reads.readsName ? [...names, 'name'] : names;
}

describe('what a predicate reads of the element a pattern step matches', () => {
  it.each([
    ["contains(@class, ' topic/p ')", ['{}class']],
    ["fn:contains(@class, 'x')", ['{}class']],
    ["@p:kind = 'k'", ['{urn:p}kind']],
    ["@a = 'x' or @a = 'y'", ['{}a']],
    ["@a || 'x' = 'yx'", ['{}a']],
    ["(@a, 'x') = 'x'", ['{}a']],
    ['@a = @b', ['{}a', '{}b']],
    ['self::p', ['name']],
    ['not(self::p) and @a', ['{}a', 'name']],
    ["local-name() = 'p'", ['name']],
    ["namespace-uri() = ''", ['name']],
    ['()', []],
  ])('%s reads %j', (predicate, expected) => {
    expect(readsOf(predicate)).toEqual(expected);
  });

  it.each([
    ["self::p = 'x'", "an element's text"],
    ["string(self::p) = 'x'", "an element's text"],
    ['string-length() = 1', "an element's text"],
    ["name() = 'p'", "an element's prefix"],
    ['@a = $v', 'a variable'],
    ['@a = .', 'the context item'],
    ['@a[. = 1]', 'a predicate'],
    ['@*', 'every attribute'],
    ['child::b', 'a child'],
    ['self::*', 'any name'],
    ['p:f(@a)', 'a function of another namespace'],
    ['position() = 1', 'a position'],
    ["@xml:lang = 'en'", 'an attribute whose prefix is not in the map'],
  ])('%s reads more: %s', (predicate) => {
    expect(readsOf(predicate)).toBe(undefined);
  });
});

describe('patterns whose predicates read only attributes and the name (XSLT §5.5.3)', () => {
  /** The names of the elements of a source that a pattern matches, from a rule over every element. */
  function namesMatching(pattern: string, source: string): string {
    const declarations = `<xsl:template match="/"><xsl:apply-templates select="//*" mode="m"/></xsl:template>
      <xsl:template match="${pattern}" mode="m" priority="1"><xsl:value-of select="name()"/></xsl:template>
      <xsl:template match="*" mode="m"/>`;
    return transform(declarations, source);
  }

  it('match each element by its own name and attributes, whatever elements were matched before', () => {
    const source = '<doc><a x="1"/><b x="1"/><a x="2"/><b x="1">t</b><a x="1">t</a></doc>';
    expect(namesMatching("*[self::a][@x = '1']", source)).toBe('aa');
    expect(namesMatching("*[local-name() = 'b' and @x = '1']", source)).toBe('bb');
    expect(namesMatching("*[string() = 't'][@x = '1']", source)).toBe('ba');
  });

  it('read an attribute in the xml namespace', () => {
    expect(namesMatching("*[@xml:lang = 'en']", '<doc><a xml:lang="en"/><b xml:lang="fr"/></doc>')).toBe('a');
  });
});
