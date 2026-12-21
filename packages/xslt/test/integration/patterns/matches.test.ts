import { NODES_OF_DOCUMENT, NODES_OF_FRAGMENTS, PatternBatch } from '@test/helpers/patterns';
import { codeOf, OVERFLOW_DECLARATION, createOverflowOptions, transform } from '@test/helpers/transform';
import { describe, expect, it } from 'vitest';

/** The patterns of the tables, matched in the document of the helpers and in the trees with no document. */
const IN_DOCUMENT = new PatternBatch(NODES_OF_DOCUMENT);
const IN_FRAGMENTS = new PatternBatch(NODES_OF_FRAGMENTS);

/** Rows of a pattern and the labels of the nodes it matches. */
type Rows = readonly (readonly [string, string])[];

/** What each of some patterns matches among a batch's nodes, each test titled as `title` gives. */
function testMatches(batch: PatternBatch, rows: Rows, title = '%s'): void {
  batch.add(rows.map(([pattern]) => pattern));
  it.each(rows)(title, (pattern, labels) => {
    expect(batch.matched(pattern)).toBe(labels);
  });
}

describe('a pattern of a node test matches', () => {
  testMatches(IN_DOCUMENT, [
    ['para', 'para1 para2 para3 para4'],
    ['child::para', 'para1 para2 para3 para4'],
    ['zzz', ''],
    ['*', 'doc1 sec1 para1 para2 sec2 para3 para4 p:note1'],
    ['p:note', 'p:note1'],
    ['p:*', 'p:note1'],
    ['*:note', 'p:note1'],
    ['Q{urn:p}note', 'p:note1'],
    ['Q{urn:p}*', 'p:note1'],
    ['Q{}para', 'para1 para2 para3 para4'],
    ['element()', 'doc1 sec1 para1 para2 sec2 para3 para4 p:note1'],
    ['element(*)', 'doc1 sec1 para1 para2 sec2 para3 para4 p:note1'],
    ['element(para)', 'para1 para2 para3 para4'],
    ['text()', 'para2/text()'],
    ['comment()', 'doc1/comment()'],
    ['processing-instruction()', 'doc1/processing-instruction()'],
    ['processing-instruction(pi)', 'doc1/processing-instruction()'],
    [`processing-instruction('pi')`, 'doc1/processing-instruction()'],
    ['processing-instruction(zzz)', ''],
    [
      'node()',
      'doc1 sec1 para1 para2 para2/text() sec2 para3 para4 p:note1 doc1/comment() doc1/processing-instruction()',
    ],
    ['@lang', 'doc1/@lang sec1/@lang para2/@lang'],
    ['@*', 'doc1/@lang sec1/@xml:id sec1/@lang para2/@lang p:note1/@p:kind'],
    ['@p:*', 'p:note1/@p:kind'],
    ['@*:kind', 'p:note1/@p:kind'],
    ['@Q{urn:p}kind', 'p:note1/@p:kind'],
    ['attribute(lang)', 'doc1/@lang sec1/@lang para2/@lang'],
    ['@node()', 'doc1/@lang sec1/@xml:id sec1/@lang para2/@lang p:note1/@p:kind'],
    ['para/namespace::p', 'para1/namespace::p para2/namespace::p para3/namespace::p para4/namespace::p'],
    ['sec/namespace-node()', 'sec1/namespace::p sec2/namespace::p'],
    ['doc/namespace::node()', 'doc1/namespace::p'],
    ['/', '/'],
    ['document-node()', '/'],
    ['document-node(element(doc))', '/'],
    ['document-node(element(zzz))', ''],
    ['child::document-node()', ''],
  ]);
});

describe('a pattern of steps matches', () => {
  testMatches(IN_DOCUMENT, [
    ['sec/para', 'para1 para2 para3'],
    ['doc/para', 'para4'],
    ['doc//para', 'para1 para2 para3 para4'],
    ['sec//para', 'para1 para2 para3'],
    ['sec/sec/para', 'para3'],
    ['doc/sec/para/text()', 'para2/text()'],
    ['doc//sec/@lang', 'sec1/@lang'],
    ['/doc', 'doc1'],
    ['/para', ''],
    ['/doc/para', 'para4'],
    ['//para', 'para1 para2 para3 para4'],
    ['//sec//para', 'para1 para2 para3'],
    ['document-node()/doc', 'doc1'],
    ['sec/child::para', 'para1 para2 para3'],
    ['sec/descendant::para', 'para1 para2 para3'],
    ['sec/descendant-or-self::*', 'sec1 para1 para2 sec2 para3'],
    ['sec/self::sec', 'sec1 sec2'],
    ['sec/self::para', ''],
    ['descendant::para', 'para1 para2 para3 para4'],
    ['self::para', 'para1 para2 para3 para4'],
    ['self::attribute()', 'doc1/@lang sec1/@xml:id sec1/@lang para2/@lang p:note1/@p:kind'],
    ['self::attribute(lang)', 'doc1/@lang sec1/@lang para2/@lang'],
    ['self::attribute() except @lang', 'doc1/@lang sec1/@xml:id sec1/@lang para2/@lang p:note1/@p:kind'],
    ['@lang/self::attribute(lang)', 'doc1/@lang sec1/@lang para2/@lang'],
  ]);
});

describe('a pattern with predicates matches', () => {
  testMatches(IN_DOCUMENT, [
    ['para[@lang]', 'para2'],
    [`*[@lang = 'fr']`, 'sec1'],
    ['para[1]', 'para1 para3 para4'],
    ['para[2]', 'para2'],
    ['para[0]', ''],
    ['para[last()]', 'para2 para3 para4'],
    ['para[position() = 2]', 'para2'],
    ['para[position() = last()]', 'para2 para3 para4'],
    ['para[$one]', 'para1 para3 para4'],
    ['para[$yes]', 'para1 para2 para3 para4'],
    ['para[not($yes)]', ''],
    ['para[$yes][@lang]', 'para2'],
    ['para[$yes][$one]', 'para1 para3 para4'],
    ['para[not(@lang)][$one]', 'para1 para3 para4'],
    ['para[last() - 1]', 'para1'],
    ['para[@lang][1]', 'para2'],
    ['para[1][@lang]', ''],
    ['para[2][@lang]', 'para2'],
    ['*[2]', 'para2 para4'],
    ['sec/*[last()]', 'sec2 para3'],
    ['sec[1]/para[1]', 'para1 para3'],
    ['sec[@lang]/para[last()]', 'para2'],
    ['descendant::para[1]', 'para1 para3'],
    ['doc/descendant::para[3]', 'para3'],
    ['self::para[1]', 'para1 para2 para3 para4'],
    ['self::para[2]', ''],
    ['sec[para]', 'sec1 sec2'],
    ['sec[sec/para]', 'sec1'],
    ['sec[.//text()]', 'sec1'],
    ['para[../@lang]', 'para1 para2 para4'],
    ['para[following-sibling::sec]', 'para1 para2'],
    ['para[current()/@lang]', 'para2'],
    ['sec[para[@lang = current()/para/@lang]]', 'sec1'],
    ['sec/para[current() is .]', 'para1 para2 para3'],
    [`para[key('by-lang', 'de') is .]`, 'para2'],
    ['para[. is $paras[2]]', 'para2'],
    ["@*[. = 'de']", 'para2/@lang'],
    [`@lang[../self::sec]`, 'sec1/@lang'],
    ["text()[. = 't']", 'para2/text()'],
    ['.[self::para][@lang]', 'para2'],
  ]);
});

describe('a predicate pattern with a number matches every item for 1 and none for any other (XSLT §5.5.3)', () => {
  testMatches(IN_DOCUMENT, [
    [
      '.[1]',
      '/ doc1 doc1/namespace::p doc1/@lang sec1 sec1/namespace::p sec1/@xml:id sec1/@lang para1 para1/namespace::p para2 para2/namespace::p para2/@lang para2/text() sec2 sec2/namespace::p para3 para3/namespace::p para4 para4/namespace::p p:note1 p:note1/namespace::p p:note1/@p:kind doc1/comment() doc1/processing-instruction()',
    ],
    ['.[2]', ''],
    ['.[self::para][1]', 'para1 para2 para3 para4'],
  ]);
});

describe('a pattern of a variable or a function call matches', () => {
  testMatches(IN_DOCUMENT, [
    ['$paras', 'para1 para2 para3'],
    ['$paras[2]', 'para2'],
    ['$paras/text()', 'para2/text()'],
    ['$paras//text()', 'para2/text()'],
    ['$paras/@lang', 'para2/@lang'],
    [`id('s1')`, 'sec1'],
    [`id('zzz')`, ''],
    [`id('s1')/para`, 'para1 para2'],
    [`id('s1')//para`, 'para1 para2 para3'],
    [`id('s1')/para[2]`, 'para2'],
    [`element-with-id('s1')/sec`, 'sec2'],
    [`key('by-lang', 'fr')`, 'sec1'],
    [`key('by-lang', 'fr')/para`, 'para1 para2'],
    ['root()', '/'],
    ['root()/doc', 'doc1'],
    ['root()//para', 'para1 para2 para3 para4'],
  ]);
});

describe('a pattern with an operator matches', () => {
  testMatches(IN_DOCUMENT, [
    ['sec | para', 'sec1 para1 para2 sec2 para3 para4'],
    ['para union @lang', 'doc1/@lang sec1/@lang para1 para2 para2/@lang para3 para4'],
    ['para | sec/para | zzz', 'para1 para2 para3 para4'],
    ['* except para', 'doc1 sec1 sec2 p:note1'],
    ['para except para[@lang]', 'para1 para3 para4'],
    ['* except (para | sec)', 'doc1 p:note1'],
    ['* except para except sec', 'doc1 p:note1'],
    ['para intersect *[@lang]', 'para2'],
    ['@* except @lang', 'sec1/@xml:id p:note1/@p:kind'],
    ['(sec | doc)/para', 'para1 para2 para3 para4'],
    ['doc/(sec | para)', 'sec1 para4'],
    ['sec/(* except para)', 'sec2'],
    ['(para)[1]', 'para1 para3 para4'],
    ['(sec | para)[1]', 'sec1 para1 para3'],
    ['(sec | para)[last()]', 'sec2 para3 para4'],
    ['(sec | para)[@lang]', 'sec1 para2'],
    [`(sec | para)[not(@lang != '')]`, 'para1 sec2 para3 para4'],
    ['(//para)[1]', 'para1'],
    ['(//para)[last()]', 'para4'],
    ['sec/(para | sec)[last()]', 'sec2 para3'],
    ['(para except para[1])[1]', 'para2'],
    ['((sec | para)[1] | para)[2]', 'para2 para4'],
    ['para except $paras', 'para4'],
    ['$paras except para[1]', 'para1 para2 para3'],
    ['$paras except //para[1]', 'para2'],
    ['$paras intersect para[@lang]', 'para2'],
  ]);
});

describe('a pattern with a variable, the root or a function call in parentheses after a step matches (XSLT §5.5.2)', () => {
  testMatches(IN_DOCUMENT, [
    ['sec/($paras)', 'para1 para2 para3'],
    ['sec/($paras | $paras)', 'para1 para2 para3'],
    ['sec/($paras)[2]', 'para2'],
    ['sec/($paras[2])', 'para2'],
    ['doc//( (: a comment :) $paras)', 'para1 para2 para3'],
    ['sec/($paras/text())', 'para2/text()'],
    ['sec/(/)', '/'],
    [`sec/(id('s1'))`, 'sec1'],
    // What is before the group starts in another tree.
    ['$fragments/($paras)', 'para1 para2 para3'],
    ['$fragments/sec/($paras)', 'para1 para2 para3'],
    ['$fragments/($paras | sec)', 'para1 para2 para3'],
    ['$fragments/sec/($paras | sec)', 'para1 para2 para3'],
    ['$fragments/(sec/($paras))', 'para1 para2 para3'],
  ]);

  IN_FRAGMENTS.add(['$paras/($fragments)', '$fragments']);
  it('with no document above, $paras/($fragments)', () => {
    expect(IN_FRAGMENTS.matched('$paras/($fragments)')).toBe(IN_FRAGMENTS.matched('$fragments'));
  });
});

// Each relative path in parentheses after a step starts as a pattern does, its first step adjusted (§5.5.3).
describe('a pattern with a path in parentheses after a step matches', () => {
  testMatches(IN_DOCUMENT, [
    ['(/)/(document-node())', '/'],
    ['/(document-node())', '/'],
    ['(/)/(document-node() | para)', '/'],
    ['(/)//(document-node())', '/'],
    ['sec/(document-node())', ''],
    ['/document-node()', ''],
    ['//document-node()', ''],
  ]);

  testMatches(
    IN_FRAGMENTS,
    [
      ['$fragments/(sec)', 'sec1 sec2'],
      ['$fragments/(@lang)', 'sec1/@lang @lang'],
      ['$fragments/(text())', 'text()'],
      ['$fragments/(sec | @lang)', 'sec1 sec1/@lang sec2 @lang'],
      ['$fragments/(sec except para)', 'sec1 sec2'],
      ['$fragments/(sec)[1]', 'sec1'],
      ['$fragments/(sec)[last()]', 'sec2'],
      ['$fragments/sec', 'sec2'],
      ['$fragments/($paras | para)[last() = 5]', 'para1 para2'],
      ['$fragments/($paras | sec)[last() = 5]', 'sec1 sec2'],
    ],
    'with no document above, %s'
  );
});

describe('a pattern with a variable, the root or a function call after a step, not in parentheses', () => {
  it.each(['sec/$paras', 'sec/$paras[1]', 'sec/(: ( :) $paras', 'sec/(para)/$paras', `sec/id('s1')`])(
    '%s raises XTSE0340',
    (pattern) => {
      const declarations = `<xsl:variable name="paras" select="//para"/><xsl:template match="${pattern}"/>`;
      expect(codeOf(() => transform(declarations))).toBe('XTSE0340');
    }
  );
});

describe('a pattern calling key() or root() with arguments the grammar does not allow (XSLT §5.5.2)', () => {
  it.each([`key('by-lang', @lang)`, `key('by-lang', string(.))`, 'root(.)', 'root($paras)/para'])(
    '%s raises XTSE0340',
    (pattern) => {
      const declarations = `<xsl:variable name="paras" select="//para"/><xsl:key name="by-lang" match="*" use="@lang"/>
        <xsl:template match="${pattern}"/>`;
      expect(codeOf(() => transform(declarations))).toBe('XTSE0340');
    }
  );
});

describe('a pattern with a static error', () => {
  it("raises the error of a step's node test before those of its predicates (exemplar's choice)", () => {
    expect(codeOf(() => transform('<xsl:template match="x:a[unknown()]"/>'))).toBe('XPST0081');
  });
});

describe('a pattern whose expression raises an error', () => {
  testMatches(IN_DOCUMENT, [
    ['para[error()]', ''],
    ['para[1 div 0]', ''],
    ['para[error()] | sec', 'sec1 sec2'],
    [`*[if (self::para) then error() else true()]`, 'doc1 sec1 sec2 p:note1'],
  ]);

  it('does not match when it reads a global variable that raises one, which no xsl:try would catch (§5.5.4)', () => {
    const declarations = `<xsl:variable name="limit" select="1 idiv 0"/>
      <xsl:template match="doc[$limit]">matched</xsl:template>
      <xsl:template match="doc">not matched</xsl:template>`;
    expect(transform(declarations)).toBe('not matched');
  });
});

describe('a pattern whose calls nest deeper than the stack allows', () => {
  it('ends the run, as the error is not one of the item being matched', () => {
    const declarations = `${OVERFLOW_DECLARATION}
      <xsl:template match="doc[f:overflow()]">matched</xsl:template>
      <xsl:template match="doc">not matched</xsl:template>`;
    expect(codeOf(() => transform(declarations, '<doc/>', createOverflowOptions()))).toBe('STACK_OVERFLOW');
  });
});

describe('a pattern for nodes with no document above them matches', () => {
  testMatches(IN_FRAGMENTS, [
    ['sec', 'sec1 sec2'],
    ['para', 'para1 para2 para3'],
    ['sec/para', 'para1 para2 para3'],
    ['sec[1]', 'sec1 sec2'],
    ['sec[2]', ''],
    ['*', 'sec1 para1 para2 sec2 para3'],
    ['text()', 'para2/text() text()'],
    ['comment()', 'comment()'],
    ['processing-instruction(pi)', 'processing-instruction()'],
    ['@lang', 'sec1/@lang para2/@lang @lang'],
    ['@lang[1]', 'sec1/@lang para2/@lang @lang'],
    ['(@lang)[1]', 'sec1/@lang para2/@lang @lang'],
    ['sec/@lang', 'sec1/@lang'],
    ['self::sec', 'sec1 sec2'],
    ['self::attribute()', 'sec1/@lang para2/@lang @lang'],
    ['descendant::para', 'para1 para2 para3'],
    ['descendant::sec', 'sec2'],
    ['descendant-or-self::sec', 'sec1 sec2'],
    ['* except para', 'sec1 sec2'],
    ['* except sec', 'para1 para2 para3'],
    ['descendant::para except para', 'para3'],
    ['descendant::para intersect para', 'para1 para2 para3'],
    ['sec/(para | sec)[last()]', 'sec2 para3'],
    // From above the root, the group holds sec1 and the three paras of the document.
    ['($paras | sec)[last() = 4]', 'sec1 sec2'],
    ['document-node()', ''],
    ['(document-node())[1]', ''],
    ['/', ''],
    ['/sec', ''],
    ['//para', ''],
    ['$paras', ''],
  ]);

  // Read literally, §5.5.3 gives the root instead of its children, so processors repair it, and they differ on these.
  testMatches(
    IN_FRAGMENTS,
    [
      ['(sec | para)[1]', 'sec1 para1 para3'],
      ['sec except self::sec', 'sec2'],
      ['sec except (sec)[1]', ''],
    ],
    "%s (exemplar's choice)"
  );
});
