import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { METHODS } from './methods.ts';
import { labelsIn, labelsOf, TREE } from './ordered-trees.ts';
import { COMPILER_OPTIONS, outcomeOf, REGIMES } from './regimes.ts';

/** Expressions by the rule they show, each with the labels of what it gives. */
type Rows = readonly (readonly [expression: string, labels: string])[];

/** The attributes `n` of the first two `x` children and what is in them. */
const N_OF_TWO = 'b@n c@n d@n e@n f@n g@n h@n i@n k@n';

/** A step that joins the first `y` children in the second `x`, then those in the first. */
const JOINED = '((x[2], x[1]) ! .//y[1])';

const PATHS: Readonly<Record<string, Rows>> = {
  'a step that is a simple map gives its nodes in document order, each once (XPath §3.3.1.1)': [
    ['/r/((x[2], x[1]) ! .//y[1])', 'c f i k'],
    ['/r/((x[2], x[1]) ! .//y[last()])', 'd g i k'],
    ['/r/((x[2], x[1]) ! .//y[position() > 1])', 'd g'],
    ['/r/((x[2], x[1]) ! .//@n)', N_OF_TWO],
    ['/r/((x[2], x[1]) ! .//@n[. > 5])', 'g@n h@n i@n k@n'],
    ['/r/((x[2], x[1]) ! .//@*[1])', 'b@id c@id d@id e@id f@id g@id h@id i@id j@id k@id'],
    ['/r/((x[2], x[1]) ! y)', 'c d i'],
    ['/r/((x[2], x[1]) ! (y | z))', 'c d i j'],
    ['/r/((x[2], x[1]) ! (z, y))', 'c d i j'],
    ['/r/((x[2], x[1]) ! .//y)', 'c d f g i k'],
    ['/r/((x[1], x[1]) ! .//y[1])', 'c f'],
    ['/r/((x[1], x[1]) ! .//@n)', 'b@n c@n d@n e@n f@n g@n'],
    ['/r/((x[1], x[1]) ! .)', 'b'],
    ['/r/(x ! .//y[1])', 'c f i k'],
    ['/r/(descendant::x ! .//y[1])', 'c f i k'],
    ['/r/(descendant::x ! .//@n)', `${N_OF_TWO} l@n`],
    ['/r/(.//y[1] ! ..//@n)', N_OF_TWO],
    ['/r/(.//y[1] ! ..)', 'b e h j'],
    ['/r/x[1]/x/(ancestor-or-self::* ! .//y[1])', 'c f i k'],
    ['/r/(x ! (y[1], .) ! .//@n)', `${N_OF_TWO} l@n`],
    ['/r/((x[2], x[1]) ! .//y[1] ! .)', 'c f i k'],
    ['/r/((x[2], x[1]) ! .//y[1] ! (., ..))', 'b c e f h i j k'],
    ['/r/((1, 2) ! $tree//y[1])', 'c f i k'],
    ['/r/(x[3] ! .//y[1])', ''],
    ['/r/none/((., .) ! .//y[1])', ''],
  ],
  'a step that is a for expression gives its nodes in document order, each once (XPath §3.3.1.1)': [
    ['/r/(for $i in (2, 1) return x[$i]//y[1])', 'c f i k'],
    ['/r/(for $x in (x[2], x[1]) return $x//@n)', N_OF_TWO],
    ['/r/(for $x in (x[2], x[1]) return $x//y[last()])', 'd g i k'],
    ['/r/(for $x in (x[2], x[1]) return $x/y)', 'c d i'],
    ['/r/(for $x in (x[2], x[1]) return ($x/y, $x))', 'b c d h i'],
    ['/r/(for $x in descendant::x return $x//y[1])', 'c f i k'],
    ['/r/(for $i in (1, 2) return x[1]//y[1])', 'c f'],
    ['/r/(for $i in (1, 2), $y in .//y[1] return $y)', 'c f i k'],
    ['/r/(for $y in .//y[1], $i in (1, 2) return $y)', 'c f i k'],
    ['/r/(for $y in reverse(.//y[1]) return $y)', 'c f i k'],
    ['/r/(for $x in x return for $i in (2, 1) return $x//y[$i])', 'c d f g i k'],
    ['/r/(for $x in (x[2], x[1]) return $x ! .//y[1])', 'c f i k'],
    ['/r/((x[2], x[1]) ! (for $i in (2, 1) return .//y[$i]))', 'c d f g i k'],
    ['/r/(for $i in () return .//y[1])', ''],
  ],
  'a step gives its nodes in document order whatever passes them on (XPath §3.3.1.1)': [
    [`/r/(let $found := ${JOINED} return $found)`, 'c f i k'],
    ['let $found := (/r/x[2], /r/x[1]) ! .//y[1] return /r/$found', 'c f i k'],
    ['let $found := (/r/x[2], /r/x[1]) ! .//@n return /r/$found', N_OF_TWO],
    ['let $found := (/r/x[2], /r/x[1]) ! .//y[1] return ($found, /r/$found, $found)', 'i k c f c f i k i k c f'],
    ['let $found := (for $i in (2, 1) return /r/x[$i]//y[1]) return $found/.', 'c f i k'],
    ['let $found := /r//y[1] return /r/(for $i in (1, 2) return $found)', 'c f i k'],
    [`/r/(if (x) then ${JOINED} else ())`, 'c f i k'],
    [`/r/(if (none) then () else ${JOINED})`, 'c f i k'],
    [`/r/(${JOINED}[true()])`, 'c f i k'],
    [`/r/(${JOINED}[@n > 2])`, 'f i k'],
    [`/r/(${JOINED} treat as element()*)`, 'c f i k'],
    ['/r/(function($nodes) { $nodes ! .//y[1] }((x[2], x[1])))', 'c f i k'],
    ['/r/(for-each((x[2], x[1]), function($x) { $x//y[1] }))', 'c f i k'],
    [`/r/([${JOINED}]?*)`, 'c f i k'],
    [`/r/(map { 'found': ${JOINED} }?found)`, 'c f i k'],
    ['/r/(x[2]//y[1], x[1]//y[1])', 'c f i k'],
    ['/r/(x[2]//y[1] | x[1]//y[1])', 'c f i k'],
    [`/r/(${JOINED} except x[1]/y)`, 'f i k'],
    ['/r/reverse(.//y[1])', 'c f i k'],
    [`/r/tail(${JOINED})`, 'c f k'],
    ['/r/sort(.//y[1], (), function($y) { -number($y/@n) })', 'c f i k'],
  ],
  'every step after such a step starts from its nodes in document order, each once (XPath §3.3.1.1)': [
    [`/r/${JOINED}/.`, 'c f i k'],
    [`/r/${JOINED}/@id`, 'c@id f@id i@id k@id'],
    [`/r/${JOINED}/string(@id)`, 'c f i k'],
    [`/r/${JOINED}/position()`, '1 2 3 4'],
    ['/r/((x[1], x[1]) ! .//y[1])/last()', '2 2'],
    [`/r/${JOINED}/..`, 'b e h j'],
    [`/r/${JOINED}/..//@n`, N_OF_TWO],
    [`/r/${JOINED}/following-sibling::*`, 'd e g j'],
    [`/r/${JOINED}/((., ..) ! .//@n)`, N_OF_TWO],
    [`/r/${JOINED}/${JOINED}`, ''],
    ['//x/((y[2], y[1]) ! .//@n)', 'c@n d@n f@n g@n i@n'],
    ['/r/x/((x, .) ! .//y[1])', 'c f i k'],
  ],
  'whatever reads the path sees its nodes in document order, each once (XPath §3.3.1.1)': [
    ['count(/r/((x[1], x[1]) ! .//y[1]))', '2'],
    ['count(/r/((x[1], x[1]) ! .//@n))', '6'],
    ['count(/r/(for $i in (1, 2) return .//@n))', '11'],
    [`exists(/r/${JOINED}), empty(/r/${JOINED}), boolean(/r/${JOINED})`, 'true false true'],
    [`(/r/${JOINED})[1]`, 'c'],
    [`(/r/${JOINED})[3]`, 'i'],
    [`(/r/${JOINED})[last()]`, 'k'],
    [`(/r/${JOINED})[position() > 2]`, 'i k'],
    [`head(/r/${JOINED})`, 'c'],
    [`tail(/r/${JOINED})`, 'f i k'],
    [`subsequence(/r/${JOINED}, 2, 2)`, 'f i'],
    [`reverse(/r/${JOINED})`, 'k i f c'],
    [`/r/${JOINED} ! position()`, '1 2 3 4'],
    [`string-join(/r/${JOINED} ! @id)`, 'cfik'],
    ['data(/r/((x[2], x[1]) ! .//@n))', '1 2 3 4 5 6 7 8 9'],
    ['sum(/r/((x[1], x[1]) ! .//@n))', '21'],
    [`index-of(/r/${JOINED} ! @id, 'k')`, '4'],
    [`deep-equal(/r/${JOINED}, /r//y[1])`, 'true'],
    [`(/r/${JOINED})[1] is /r/x[1]/y[1]`, 'true'],
    ['//x[count(./((., .) ! .//y[1])) = 2]', 'b h'],
    ["//x[(./((x, .) ! .//y[1]))[1]/@id = 'c']", 'b'],
    [`some $y in (/r/${JOINED})[1] satisfies $y/@id = 'c'`, 'true'],
    [`for $y in /r/${JOINED} return $y`, 'c f i k'],
    ['array:size(array { /r/((x[1], x[1]) ! .//y[1]) })', '2'],
  ],
  'a simple map, a for expression and a path of atomic values keep the order they are evaluated in (XPath §3.15, §3.9, §3.3.1.1)':
    [
      ['(/r/x[2], /r/x[1]) ! .//y[1]', 'i k c f'],
      ['(/r/x[2], /r/x[1]) ! .//@n', 'h@n i@n k@n b@n c@n d@n e@n f@n g@n'],
      ['/r/x[1] ! (., .) ! .//y[1]', 'c f c f'],
      ['for $i in (2, 1) return /r/x[$i]//y[1]', 'i k c f'],
      ['for $i in (1, 2), $y in /r/x[1]//y[1] return $y', 'c f c f'],
      ['let $found := (/r/x[2], /r/x[1]) ! .//y[1] return $found', 'i k c f'],
      ['let $found := (/r/x[2], /r/x[1]) ! .//y[1] return $found/string(@id)', 'i k c f'],
      ['(/r/x[2], /r/x[1], /r/x[2])/string(@id)', 'h b h'],
      ['/r/((x[2], x[1]) ! .//y[1]/string(@id))', 'i k c f'],
      ['/r/((x[1], x[1]) ! .//@n/number())', '1 2 3 4 5 6 1 2 3 4 5 6'],
      ['/r/count(((x[1], x[1]) ! .//y[1]))', '4'],
      [`/r/${JOINED}[1]`, 'i'],
      [`/r/${JOINED}[position() < 4]`, 'c i k'],
      ['(/r/x[2]//y[1], /r/x[1]//y[1])', 'i k c f'],
      ['reverse(/r//y[1])', 'k i f c'],
    ],
  'attributes after // are in document order, each once, whatever nodes are before it (XPath §3.3.5)': [
    ['(/r/x[2], /r/x[1])//@n', N_OF_TWO],
    ['(/r/x[2], /r/x[1], /r/@n)//@n', N_OF_TWO],
    ['(/r/@n, /r/x[2], /r/x[1])//@n', N_OF_TWO],
    ['(/r/x[2], /r/x[1], /r/namespace::xml)//@n', N_OF_TWO],
    ['(/r/x[2], /r/x[1], (//text())[1])//@n', N_OF_TWO],
    ['(/r/x[1], /r/x[1]/x, /r/@n)//@n', 'b@n c@n d@n e@n f@n g@n'],
    ['(/r/x[1], /r/@n, /r/x[1])//@n', 'b@n c@n d@n e@n f@n g@n'],
    ['(/r/x[1]/x, /r/x[1], /r/@n)//@n', 'b@n c@n d@n e@n f@n g@n'],
    ['(/r/x[2], /r/x[1], /r/@n)//@n[. > 5]', 'g@n h@n i@n k@n'],
    ['(/r/x[2], /r/x[1], /r/@n)//@*[1]', 'b@id c@id d@id e@id f@id g@id h@id i@id j@id k@id'],
    ['(/r/x[2], /r/x[1], /r/@n)//@*[last()]', 'b@n c@n d@n e@n f@n g@n h@n i@n j@id k@n'],
    ['(/r/x[2], /r/x[1], /r/@n)//@n/..', 'b c d e f g h i k'],
    ['(/r/x[2], /r/x[1], /r/@n)//@n/position()', '1 2 3 4 5 6 7 8 9'],
    ['count((/r, /r/x[1], /r/@n)//@n)', '11'],
    ['((/r/x[2], /r/x[1], /r/@n)//@n)[1]', 'b@n'],
    ['data((/r/x[2], /r/x[1], /r/@n)//@n)', '1 2 3 4 5 6 7 8 9'],
    ['(/r/@n, /r/@id)//@n', ''],
    ['(/r/x[2], /r/x[1], /r/@n)//y[1]', 'c f i k'],
    ['(/r/x[2], /r/x[1], /r/@n)//y', 'c d f g i k'],
  ],
  'the nodes of one tree all come before those of another (XPath §2.4.1), the tree made first before the other': [
    ['($other/r/x[2], /r/x[2], $other/r/x[1], /r/x[1])//@n', `${N_OF_TWO} n@n o@n p@n q@n r@n`],
    ['($other, /r, $other/r, /r/x)//@n[. > 9]', 'l@n m@n n@n o@n p@n q@n r@n'],
    ['($other/r/x[2], /r/x[2], $other/r/x[1], /r/x[1])//@*[1][. > "n"]', 'o@id p@id q@id r@id'],
    ['count(($other, $other/r, /r)//@n)', '17'],
    ['($other/r/x[2], /r/x[2], $other/r/x[1], /r/x[1])//y[1]', 'c f i k o r'],
    ['/r/(($other/r/x[2], x[2], $other/r/x[1], x[1]) ! .//y[1])', 'c f i k o r'],
    ['/r/(for $tree in ($other, $tree, $other) return $tree//y[1])', 'c f i k o r'],
    ['($other, $tree)/((.//x[2], .//x[1]) ! .//y[1])', 'c f i k o r'],
  ],
  'a part that may wait for a resource leaves the nodes in document order, each once (XPath §3.3.1.1)': [
    ["/r/((x[2], x[1]) ! .//y[1][doc-available('fe' || 'ed.xml')])", 'c f i k'],
    ["/r/((x[2], x[1])[doc-available('fe' || 'ed.xml')] ! .//y[1])", 'c f i k'],
    ["/r/(for $x in (x[2], x[1])[doc-available('fe' || 'ed.xml')] return $x//@n)", N_OF_TWO],
    ["/r[doc-available('fe' || 'ed.xml')]/((x[2], x[1]) ! .//y[1])", 'c f i k'],
    ["count(/r[doc-available('fe' || 'ed.xml')]/((x[1], x[1]) ! .//y[1]))", '2'],
    ["(/r/x[2], /r/x[1], /r/@n)[doc-available('fe' || 'ed.xml')]//@n", N_OF_TWO],
    ["(/r/x[2], /r/x[1], /r/@n)//@n[doc-available('fe' || 'ed.xml')]", N_OF_TWO],
  ],
};

describe.each(REGIMES)('the order of nodes, $name', (regime) => {
  describe.each(Object.entries(PATHS))('%s', (_rule, rows) => {
    it.each(rows)('%s', async (expression, labels) => {
      const actual = await labelsIn(regime, expression);
      expect(actual.join(' ')).toBe(labels);
    });
  });

  it.each([
    ['/library/((book, 1) ! .)', 'XPTY0018'],
    ['/library/(for $i in (1, 2) return (book[$i], $i))', 'XPTY0018'],
    ['(/library/@xml:lang, 1)//@id', 'XPTY0019'],
    ['(1, /library/@xml:lang)//@id', 'XPTY0019'],
  ])('raises the error of a step for %s', async (expression, code) => {
    expect(await outcomeOf(regime, expression)).toMatchObject({ code });
  });
});

describe.each(METHODS)('the order of nodes, $name', (methods) => {
  const compiler = new XPathCompiler(COMPILER_OPTIONS);

  it.each(['/r/((x[2], x[1], x[2]) ! .//@n)', '(/r/x[2], /r/x[1], /r/x[2], /r/@n)//@n'])(
    'is that of the document in each form of the result of %s',
    async (expression) => {
      const executable = compiler.compile(expression, { variables: [] });
      const numbers = [1, 2, 3, 4, 5, 6, 7, 8, 9];
      const value = await methods.call('evaluate', executable, TREE);
      expect(labelsOf(value).join(' ')).toBe(N_OF_TWO);
      const strings = numbers.map(String);
      const nodes = await methods.call('selectNodes', executable, TREE);
      expect(nodes.map((node) => node.stringValue)).toEqual(strings);
      expect(await methods.call('evaluateStrings', executable, TREE)).toEqual(strings);
      expect(await methods.call('evaluateNumbers', executable, TREE)).toEqual(numbers);
      expect(await methods.call('evaluateBoolean', executable, TREE)).toBe(true);
    }
  );
});
