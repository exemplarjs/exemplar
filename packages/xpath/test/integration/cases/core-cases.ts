import type { Cases } from './case.ts';

/** A collation that ignores case and accents. */
const PRIMARY = "'http://www.w3.org/2013/collation/UCA?strength=primary'";
/** A UCA collation that compares a run of digits as a number. */
const NUMERIC = "'http://www.w3.org/2013/collation/UCA?numeric=yes'";

/** A collation that ignores the case of ASCII letters. */
const ASCII_CASE = "'http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive'";

/** The core functions: booleans, sequences, aggregates, strings, numbers, nodes, the context, QNames, errors and URIs. */
export const CORE_CASES: Cases = {
  booleans: [
    [
      'true(), false(), boolean(//book), not(//magazine)',
      ['xs:boolean true', 'xs:boolean false', 'xs:boolean true', 'xs:boolean true'],
    ],
    ['boolean((1, 2))', { code: 'FORG0006' }],
  ],
  sequences: [
    [
      'empty(()), exists(//book), count(//book), head(//book/@id) ! string(), tail(1 to 3)',
      ['xs:boolean true', 'xs:boolean true', 'xs:integer 3', 'xs:string b1', 'xs:integer 2', 'xs:integer 3'],
    ],
    [
      'reverse(1 to 3), unordered(4), insert-before((1, 2), 2, 9), remove((1, 2, 3), 2)',
      ['xs:integer 3', 'xs:integer 2', 'xs:integer 1', 'xs:integer 4']
        .concat(['xs:integer 1', 'xs:integer 9', 'xs:integer 2'])
        .concat(['xs:integer 1', 'xs:integer 3']),
    ],
    [
      'subsequence(1 to 5, 4), subsequence(1 to 5, 2, 2)',
      ['xs:integer 4', 'xs:integer 5', 'xs:integer 2', 'xs:integer 3'],
    ],
    [
      `distinct-values((1, 1.0, 'a', 'A')), distinct-values(('a', 'A'), ${PRIMARY})`,
      ['xs:integer 1', 'xs:string a', 'xs:string A', 'xs:string a'],
    ],
    [
      `index-of((10, 20, 10), 10), index-of(('a', 'B'), 'b', ${ASCII_CASE})`,
      ['xs:integer 1', 'xs:integer 3', 'xs:integer 2'],
    ],
    [
      `deep-equal((1, 'a'), (1, 'a')), deep-equal(//book[1], //book[2]), deep-equal('a', 'A', ${ASCII_CASE})`,
      ['xs:boolean true', 'xs:boolean false', 'xs:boolean true'],
    ],
    ["zero-or-one(()), one-or-more(1), exactly-one('x')", ['xs:integer 1', 'xs:string x']],
    ['zero-or-one((1, 2))', { code: 'FORG0003' }],
    ['one-or-more(())', { code: 'FORG0004' }],
    ['exactly-one(())', { code: 'FORG0005' }],
  ],
  aggregates: [
    [
      "sum(//@year), sum((), 'none'), avg((1, 2, 3, 6)), max(//@year), min(('b', 'a')), min((3, 1.5, 2))",
      ['xs:double 5753', 'xs:string none', 'xs:decimal 3', 'xs:double 1973', 'xs:string a', 'xs:decimal 1.5'],
    ],
    [`max(('a', 'B'), ${PRIMARY}), min(('b', 'A'), ${PRIMARY}), max(())`, ['xs:string B', 'xs:string A']],
    ["avg(('a', 'b'))", { code: 'FORG0006' }],
    ["sum((1, 'a'))", { code: 'FORG0006' }],
  ],
  strings: [
    [
      "//book[1]/dc:title/string(), string(//book[1]/@id), (//author)[1]/string-length(), string-length('héllo')",
      ['xs:string Dune', 'xs:string b1', 'xs:integer 13', 'xs:integer 5'],
    ],
    ["//note/normalize-space(), normalize-space('  a  b ')", ['xs:string A desert planet.', 'xs:string a b']],
    [
      "concat('a', 1, ()), string-join(('a', 'b')), string-join(1 to 3, '-')",
      ['xs:string a1', 'xs:string ab', 'xs:string 1-2-3'],
    ],
    [
      "substring('motor car', 6), substring('metadata', 4, 3), substring('12345', 1.5, 2.6)",
      ['xs:string  car', 'xs:string ada', 'xs:string 234'],
    ],
    [
      `contains('abc', 'b'), contains('ABC', 'b', ${ASCII_CASE}), starts-with('abc', 'ab'),
       starts-with('ABC', 'ab', ${ASCII_CASE}), ends-with('abc', 'bc'), ends-with('ABC', 'bc', ${ASCII_CASE})`,
      Array.from({ length: 6 }, () => 'xs:boolean true'),
    ],
    [
      `substring-before('tattoo', 'attoo'), substring-before('ABC', 'b', ${ASCII_CASE}),
       substring-after('tattoo', 'tat'), substring-after('ABC', 'b', ${ASCII_CASE})`,
      ['xs:string t', 'xs:string A', 'xs:string too', 'xs:string C'],
    ],
    [
      "upper-case('aBc'), lower-case('aBc'), translate('bar', 'abc', 'ABC')",
      ['xs:string ABC', 'xs:string abc', 'xs:string BAr'],
    ],
    [
      "codepoints-to-string((72, 105)), string-to-codepoints('Hi')",
      ['xs:string Hi', 'xs:integer 72', 'xs:integer 105'],
    ],
    [
      `compare('a', 'b'), compare('a', 'A', ${PRIMARY}), codepoint-equal('a', 'a'),
       contains-token('red green', 'green'), contains-token('a B', 'b', ${ASCII_CASE})`,
      ['xs:integer -1', 'xs:integer 0', 'xs:boolean true', 'xs:boolean true', 'xs:boolean true'],
    ],
    [
      `string-to-codepoints(normalize-unicode(codepoints-to-string((101, 769)))),
       string-to-codepoints(normalize-unicode(codepoints-to-string(233), 'NFD'))`,
      ['xs:integer 233', 'xs:integer 101', 'xs:integer 769'],
    ],
    [
      "encode-for-uri('a b/c'), iri-to-uri('http://x.org/a b'), escape-html-uri('http://x.org/é b')",
      ['xs:string a%20b%2Fc', 'xs:string http://x.org/a%20b', 'xs:string http://x.org/%C3%A9 b'],
    ],
    [
      "collation-key('a') eq collation-key('a'), collation-key('a') eq collation-key('b')",
      ['xs:boolean true', 'xs:boolean false'],
    ],
    [
      `collation-key('abc', ${PRIMARY}) eq collation-key('ÁBC', ${PRIMARY}),
       collation-key('abc', ${PRIMARY}) lt collation-key('abd', ${PRIMARY}),
       map:merge((map{collation-key('A', ${PRIMARY}): 1}, map{collation-key('a', ${PRIMARY}): 2}),
         map{'duplicates': 'use-last'})?(collation-key('A', ${PRIMARY}))`,
      ['xs:boolean true', 'xs:boolean true', 'xs:integer 2'],
    ],
    ["normalize-unicode('a', 'NFX')", { code: 'FOCH0003' }],
    ["compare('a', 'b', 'urn:no-such-collation')", { code: 'FOCH0002' }],
    ['codepoints-to-string(0)', { code: 'FOCH0001' }],
  ],
  numbers: [
    [
      'abs(-3), ceiling(1.2), floor(-1.5), round(2.5), round(-2.5), round(1.2345, 2)',
      ['xs:integer 3', 'xs:decimal 2', 'xs:decimal -2', 'xs:decimal 3', 'xs:decimal -2', 'xs:decimal 1.23'],
    ],
    ['round-half-to-even(2.5), round-half-to-even(1.235, 2)', ['xs:decimal 2', 'xs:decimal 1.24']],
    ["number(), number('12'), number('x')", ['xs:double NaN', 'xs:double 12', 'xs:double NaN']],
    [
      `math:pi(), math:exp(0), math:exp10(2), math:log(1), math:log10(100), math:sqrt(16), math:sin(0),
       math:cos(0), math:tan(0), math:asin(0), math:acos(1), math:atan(0), math:pow(2, 10), math:atan2(0, 1)`,
      ['xs:double 3.141592653589793', 'xs:double 1', 'xs:double 100', 'xs:double 0', 'xs:double 2']
        .concat(['xs:double 4', 'xs:double 0', 'xs:double 1', 'xs:double 0', 'xs:double 0', 'xs:double 0'])
        .concat(['xs:double 0', 'xs:double 1024', 'xs:double 0']),
    ],
    ["abs('1')", { code: 'XPTY0004' }],
  ],
  nodes: [
    [
      '//book[1]/node-name(), node-name((//@year)[1]), //book[1]/nilled(), nilled(//book[1])',
      ['xs:QName book', 'xs:QName year', 'xs:boolean false', 'xs:boolean false'],
    ],
    [
      'base-uri(), base-uri(//book[1]), document-uri(), document-uri(//book[1])',
      [
        'xs:anyURI http://example.com/data/books.xml',
        'xs:anyURI http://example.com/data/books.xml',
        'xs:anyURI http://example.com/data/books.xml',
      ],
    ],
    [
      '//em/root() is /, root(//em) is /, //em/has-children(), has-children(//ref)',
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean true', 'xs:boolean false'],
    ],
    [
      '//em/path(), path(//book[3]/@id)',
      ['xs:string /Q{}library[1]/Q{}book[1]/Q{}note[1]/Q{}em[1]', 'xs:string /Q{}library[1]/Q{}book[3]/@id'],
    ],
    [
      `//book[1]/dc:title/name(), name(//book[1]/dc:title), local-name((//dc:title)[1]), (//dc:title)[1]/local-name(),
       namespace-uri((//dc:title)[1]), (//dc:title)[1]/namespace-uri()`,
      ['xs:string dc:title', 'xs:string dc:title', 'xs:string title', 'xs:string title'].concat([
        'xs:anyURI http://purl.org/dc/elements/1.1/',
        'xs:anyURI http://purl.org/dc/elements/1.1/',
      ]),
    ],
    [
      'data(//@year), (//price)[1]/data()',
      ['xs:untypedAtomic 1965', 'xs:untypedAtomic 1815', 'xs:untypedAtomic 1973', 'xs:untypedAtomic 12.50'],
    ],
    [
      "//book[3]/lang('de'), lang('en', //book[1]), lang('de', //book[1])",
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean false'],
    ],
    [
      'innermost(//book | //note) ! name(), outermost(//book | //note) ! name()',
      ['xs:string note', 'xs:string book', 'xs:string book', 'xs:string book', 'xs:string book', 'xs:string book'],
    ],
    [
      'generate-id() eq generate-id(/), generate-id(//book[1]) ne generate-id(//book[2]), generate-id(())',
      ['xs:boolean true', 'xs:boolean true', 'xs:string '],
    ],
    [
      "id('b2 b3')/@year, id('b1', //em)/@year, element-with-id('b2')/string(@id), element-with-id('b3', /)/string(@id)",
      ['attribute year "1815"', 'attribute year "1973"', 'attribute year "1965"', 'xs:string b2', 'xs:string b3'],
    ],
    ["idref('b1') ! name(), idref('b2', /) ! name(..)", ['xs:string to', 'xs:string ref']],
    ['node-name(1)', { code: 'XPTY0004' }],
  ],
  context: [
    [
      '(10, 20, 30)[position() = last()], static-base-uri(), default-collation(), default-language()',
      [
        'xs:integer 30',
        'xs:anyURI http://example.com/data/',
        'xs:string http://www.w3.org/2005/xpath-functions/collation/codepoint',
        'xs:language en',
      ],
    ],
    ["environment-variable('HOME'), available-environment-variables()", []],
  ],
  qnames: [
    [
      `QName('urn:x', 'x:item'), prefix-from-QName(QName('urn:x', 'x:item')), local-name-from-QName(QName('urn:x', 'x:item')),
       namespace-uri-from-QName(QName('urn:x', 'x:item'))`,
      ['xs:QName x:item', 'xs:NCName x', 'xs:NCName item', 'xs:anyURI urn:x'],
    ],
    [
      "resolve-QName('dc:title', /library) => namespace-uri-from-QName(), namespace-uri-for-prefix('dc', /library), sort(in-scope-prefixes(/library))",
      [
        'xs:anyURI http://purl.org/dc/elements/1.1/',
        'xs:anyURI http://purl.org/dc/elements/1.1/',
        'xs:string dc',
        'xs:string xml',
      ],
    ],
    ["resolve-QName('no:title', /library)", { code: 'FONS0004' }],
    ["QName('', 'x:item')", { code: 'FOCA0002' }],
  ],
  'errors and URIs': [
    ["trace(1), trace(2, 'label')", ['xs:integer 1', 'xs:integer 2']],
    [
      "resolve-uri('a/b.xml'), resolve-uri('../c', 'http://x.org/p/q/')",
      ['xs:anyURI http://example.com/data/a/b.xml', 'xs:anyURI http://x.org/p/c'],
    ],
    ['error()', { code: 'FOER0000' }],
    ["error(QName('urn:app', 'app:E1'))", { code: 'Q{urn:app}E1' }],
    ["error((), 'boom')", { code: 'FOER0000', description: 'boom' }],
    ["error(QName('urn:app', 'E2'), 'with a value', //book[1])", { code: 'Q{urn:app}E2', description: 'with a value' }],
    ["resolve-uri('a', 'not absolute')", { code: 'FORG0002' }],
  ],
  'other languages': [
    ["load-xquery-module('urn:m')", { code: 'FOQM0006' }],
    ["load-xquery-module('urn:m', map {})", { code: 'FOQM0006' }],
    ['transform(map {})', { code: 'FOXT0004' }],
  ],
  'function items': [
    [
      'true#0(), false#0(), boolean#1(0), not#1(()), empty#1(()), exists#1(()), count#1((1, 2)), head#1((3, 4))',
      [
        'xs:boolean true',
        'xs:boolean false',
        'xs:boolean false',
        'xs:boolean true',
        'xs:boolean true',
        'xs:boolean false',
      ].concat(['xs:integer 2', 'xs:integer 3']),
    ],
    [
      "name#1(//em), local-name#1((//dc:title)[1]), string-length#1('abc'), normalize-space#1(' a ')",
      ['xs:string em', 'xs:string title', 'xs:integer 3', 'xs:string a'],
    ],
  ],
  'more values': [
    [
      "distinct-values(//tags/tokenize(.)), max((1, 2.5e0)), min((xs:anyURI('b'), 'a'))",
      ['xs:string sf', 'xs:string classic', 'xs:string romance', 'xs:string fantasy', 'xs:double 2.5', 'xs:string a'],
    ],
    [
      'round(25, -1), round-half-to-even(35, -1), round(12.5e0), round(-0.5e0)',
      ['xs:integer 30', 'xs:integer 40', 'xs:double 13', 'xs:double -0'],
    ],
    [
      'path(/), path(//comment()), path((//text())[1]), path(//processing-instruction()), path(/library/@xml:lang)',
      [
        'xs:string /',
        'xs:string /comment()[1]',
        'xs:string /Q{}library[1]/Q{}book[1]/Q{http://purl.org/dc/elements/1.1/}title[1]/text()[1]',
        'xs:string /Q{}library[1]/processing-instruction(shelf)[1]',
        'xs:string /Q{}library[1]/@Q{http://www.w3.org/XML/1998/namespace}lang',
      ],
    ],
    [
      "//book[1]/@*[local-name() = 'year'] ! string(), //book[1]/@*[name() = 'id'] ! string(), sum(//tags/string-length()), count(//tags[string-length() = 7])",
      ['xs:string 1965', 'xs:string b1', 'xs:integer 32', 'xs:integer 1'],
    ],
    [
      "deep-equal(//book[1], //book[1]), deep-equal(map {'a': [1]}, map {'a': [1]}), deep-equal([1, 2], [1, 3]), deep-equal(parse-xml('<a x=\"1\"><!--c--><b/></a>'), parse-xml('<a x=\"1\"><b/></a>'))",
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean false', 'xs:boolean true'],
    ],
    ["max((1, 'a'))", { code: 'FORG0006' }],
  ],
  collations: [
    [
      `compare('a', 'B', 'http://www.w3.org/2013/collation/UCA?lang=en;strength=secondary'),
       compare('a10', 'a9', 'http://www.w3.org/2013/collation/UCA?numeric=yes'), index-of(('a', 'A', 'b'), 'a', ${PRIMARY}),
       compare('a', 'b', 'http://www.w3.org/2013/collation/UCA?nonsense=1')`,
      ['xs:integer -1', 'xs:integer 1', 'xs:integer 1', 'xs:integer 2', 'xs:integer -1'],
    ],
    ["compare('a', 'b', 'http://www.w3.org/2013/collation/UCA?nonsense=1;fallback=no')", { code: 'FOCH0002' }],
    [`contains('abc', 'B', ${PRIMARY}), contains('abc', 'd', ${PRIMARY})`, ['xs:boolean true', 'xs:boolean false']],
    [
      `contains('Chapter-100', 'Chapter-10', ${NUMERIC}), contains('Chapter-10 a', 'Chapter-10', ${NUMERIC}),
       starts-with('100 a', '10', ${NUMERIC}), ends-with('a 110', '10', ${NUMERIC}), contains('a 007 b', '7', ${NUMERIC})`,
      ['xs:boolean false', 'xs:boolean true', 'xs:boolean false', 'xs:boolean false', 'xs:boolean true'],
    ],
    [
      `substring-after('Chapter-100-bis', 'Chapter-10', ${NUMERIC}), substring-before('v12 12', '12', ${NUMERIC})`,
      ['xs:string ', 'xs:string v'],
    ],
  ],
};
