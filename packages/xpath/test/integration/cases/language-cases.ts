import type { Cases } from './case.ts';

/** The language beyond its functions: values, operators, paths, control, function items, structures and types. */
export const LANGUAGE_CASES: Cases = {
  values: [
    [
      '1, 1.5, 1.5e0, "a", \'b\', (), (1, 2)[2]',
      ['xs:integer 1', 'xs:decimal 1.5', 'xs:double 1.5', 'xs:string a', 'xs:string b', 'xs:integer 2'],
    ],
  ],
  arithmetic: [
    [
      '1 + 2, 5 - 3, 2 * 3, 7 div 2, 7 idiv 2, 7 mod 2, -(1), +1, 1 + 1.5e0',
      ['xs:integer 3', 'xs:integer 2', 'xs:integer 6', 'xs:decimal 3.5', 'xs:integer 3', 'xs:integer 1'].concat([
        'xs:integer -1',
        'xs:integer 1',
        'xs:double 2.5',
      ]),
    ],
    [
      "xs:date('2024-03-01') - xs:date('2024-02-01'), xs:dayTimeDuration('PT1H') * 2, xs:date('2024-01-31') + xs:yearMonthDuration('P1M')",
      ['xs:dayTimeDuration P29D', 'xs:dayTimeDuration PT2H', 'xs:date 2024-02-29'],
    ],
    [
      "//@year[. = '1815'] + 1, sum(//book/@year ! xs:integer(.)), -//book[1]/@year",
      ['xs:double 1816', 'xs:integer 5753', 'xs:double -1965'],
    ],
    ['1 div 0', { code: 'FOAR0001' }],
    ["1 + 'a'", { code: 'XPTY0004' }],
    ["xs:untypedAtomic('x') + 1", { code: 'FORG0001' }],
  ],
  comparisons: [
    ["1 eq 1, 'a' lt 'b', 1 ne 2, 2 gt 1, 2 ge 2, 1 le 1, () eq 1", Array.from({ length: 6 }, () => 'xs:boolean true')],
    [
      '(1, 2) = 2, (1, 2) != 1, 1 < 2, 2 > 1, 1 <= 1, 2 >= 3',
      Array.from({ length: 5 }, () => 'xs:boolean true').concat(['xs:boolean false']),
    ],
    [
      '//book[1] is (//book)[1], //book[1] << //book[2], //book[2] >> //book[1], () is //book[1]',
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean true'],
    ],
    [
      'count(//book) > 2, count(//book) = 3, count(//magazine) eq 0, count(//book) < 2, 2 >= count(//book)',
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean true', 'xs:boolean false', 'xs:boolean false'],
    ],
    [
      '5 = (1 to 10), 11 = (1 to 10), (1 to 10) = 0, 1.5 = (1 to 2), //@year = (1800 to 1900)',
      ['xs:boolean true', 'xs:boolean false', 'xs:boolean false', 'xs:boolean false', 'xs:boolean true'],
    ],
    [
      "//book[@id = 'b2']/@year, //book[author = 'Jane Austen']/string(@id), //book[@id != 'b1'][1]/string(@id), //book[tags = //ref/@to]",
      ['attribute year "1815"', 'xs:string b2', 'xs:string b2'],
    ],
    [
      "//book[@year > 1900]/string(@id), //book[price < 10]/string(@id), //book[9.99 = price]/string(@id), //book[@year eq '1815']/string(@id)",
      ['xs:string b1', 'xs:string b3', 'xs:string b2', 'xs:string b3', 'xs:string b3', 'xs:string b2'],
    ],
    [
      "//*[local-name() = 'em'] ! name(), //book[name() = 'book'][1]/string(@id), (//*[name() = 'dc:title'])[last()]/string()",
      ['xs:string em', 'xs:string b1', 'xs:string Momo'],
    ],
    ["'a' = 1", { code: 'XPTY0004' }],
    ['(1, 2) eq 1', { code: 'XPTY0004' }],
  ],
  logic: [
    [
      "1 = 1 and 2 = 2, 1 = 2 or 2 = 2, //book[@year > 1900 and price < 10]/string(@id), //book[@id = 'b1' or @id = 'b2']/string(@id)",
      ['xs:boolean true', 'xs:boolean true', 'xs:string b3', 'xs:string b1', 'xs:string b2'],
    ],
    ['false() and error(), true() or error(), //magazine[error()]', ['xs:boolean false', 'xs:boolean true']],
  ],
  sequences: [
    [
      'count(//book | //author), count(//book union //book), count((//book, //author) intersect //author), count(//book except //book[1])',
      ['xs:integer 6', 'xs:integer 3', 'xs:integer 3', 'xs:integer 2'],
    ],
    [
      "1 to 3, 3 to 1, (1, 2) ! (. * 2), 'a' || 1 || ()",
      ['xs:integer 1', 'xs:integer 2', 'xs:integer 3', 'xs:integer 2', 'xs:integer 4', 'xs:string a1'],
    ],
    ['(1, 2) | //book', { code: 'XPTY0004' }],
  ],
  paths: [
    [
      '//em/ancestor::*/name(), //em/ancestor-or-self::em/name(), //note/parent::book/string(@id), //book[2]/following-sibling::book/string(@id), //book[2]/preceding-sibling::book/string(@id)',
      [
        'xs:string library',
        'xs:string book',
        'xs:string note',
        'xs:string em',
        'xs:string b1',
        'xs:string b3',
        'xs:string b1',
      ],
    ],
    [
      'count(//tags[1]/following::*), count(//book[3]/preceding::*), count(/descendant-or-self::node()), //book[1]/self::book/string(@id), count(/library/namespace::*)',
      ['xs:integer 13', 'xs:integer 12', 'xs:integer 37', 'xs:string b1', 'xs:integer 2'],
    ],
    [
      '//book[1]/string(@id), //book[last()]/string(@id), //book[position() < 3]/string(@id), (//book)[2 - 1]/string(@id), //author[1] ! string()',
      ['xs:string b1', 'xs:string b3', 'xs:string b1', 'xs:string b2', 'xs:string b1'].concat([
        'xs:string Frank Herbert',
        'xs:string Jane Austen',
        'xs:string Michael Ende',
      ]),
    ],
    [
      'count(//book//@*), count(/library/book[2]/@*), count(//@*), (1 to 10)[. mod 3 = 0], //book[tags][2]/string(@id)',
      ['xs:integer 8', 'xs:integer 2', 'xs:integer 9', 'xs:integer 3', 'xs:integer 6', 'xs:integer 9', 'xs:string b2'],
    ],
    [
      "count(//node()), //comment() ! string(), //processing-instruction('shelf') ! string(), //text()[. = 'Dune'] ! name(..)",
      ['xs:integer 36', 'xs:string  three books ', 'xs:string by-year', 'xs:string dc:title'],
    ],
    [
      'count(//*:title), count(//dc:*), count(//element(book)), count(//attribute(id)), (/) instance of document-node(element(library)), count(./library)',
      ['xs:integer 3', 'xs:integer 3', 'xs:integer 3', 'xs:integer 3', 'xs:boolean true', 'xs:integer 1'],
    ],
    [
      "//book[1]/(price, @year) ! string(), //book/dc:title/string()[starts-with(., 'M')], (//book/@id)[last()] ! string()",
      ['xs:string 1965', 'xs:string 12.50', 'xs:string Momo', 'xs:string b3'],
    ],
    ['(1, 2)/x', { code: 'XPTY0019' }],
    ['//book/(1, .)', { code: 'XPTY0018' }],
  ],
  control: [
    [
      'for $a in (1, 2), $b in (10, 20) return $a + $b, let $x := 3, $y := $x * 2 return $y',
      ['xs:integer 11', 'xs:integer 21', 'xs:integer 12', 'xs:integer 22', 'xs:integer 6'],
    ],
    [
      "if (//book) then 'yes' else 'no', if (()) then 1 else 2, some $b in //book satisfies $b/@year < 1900, every $b in //book satisfies $b/price",
      ['xs:string yes', 'xs:integer 2', 'xs:boolean true', 'xs:boolean true'],
    ],
    [
      "//book[some $t in tokenize(tags) satisfies $t = 'classic']/string(@id), //book[contains(tags, lower-case(upper-case('classic')))]/string(@id)",
      ['xs:string b1', 'xs:string b2', 'xs:string b1', 'xs:string b2'],
    ],
  ],
  'function items': [
    [
      "function($n) { $n + 1 }(1), let $f := upper-case#1 return $f('a'), substring(?, 2)('abc'), 'a' => upper-case(), 'b' => (upper-case#1)()",
      ['xs:integer 2', 'xs:string A', 'xs:string bc', 'xs:string A', 'xs:string B'],
    ],
    [
      'let $add := function($a) { function($b) { $a + $b } } return $add(1)(2), let $f := concat(?, ?, "!") return $f("a", "b")',
      ['xs:integer 3', 'xs:string ab!'],
    ],
    [
      'let $fact := function($f, $n) { if ($n le 1) then 1 else $n * $f($f, $n - 1) } return $fact($fact, 5), map {1: "a"}(1), [5, 6](2)',
      ['xs:integer 120', 'xs:string a', 'xs:integer 6'],
    ],
    ['upper-case#1(1, 2)', { code: 'XPTY0004' }],
    ['substring(?, 1)(1, 2)', { code: 'XPTY0004' }],
  ],
  structures: [
    [
      "map {'a': 1, 'b': (2, 3)}, [1, (2, 3)], array {1, (2, 3)}, map {'a': 1}?a, [1, 2]?2, [1, 2]?*, map {'a': 1, 'b': 2}?('b')",
      [
        'map{xs:string a: xs:integer 1, xs:string b: (xs:integer 2, xs:integer 3)}',
        '[xs:integer 1, (xs:integer 2, xs:integer 3)]',
      ].concat([
        '[xs:integer 1, xs:integer 2, xs:integer 3]',
        'xs:integer 1',
        'xs:integer 2',
        'xs:integer 1',
        'xs:integer 2',
        'xs:integer 2',
      ]),
    ],
    [
      '([1, 2], [3]) ! ?1, (map {"k": 1}, map {"k": 2})?k',
      ['xs:integer 1', 'xs:integer 3', 'xs:integer 1', 'xs:integer 2'],
    ],
    ["map {'a': 1, 'a': 2}", { code: 'XQDY0137' }],
    ['[1]?2', { code: 'FOAY0001' }],
    ['1?a', { code: 'XPTY0004' }],
  ],
  types: [
    [
      "1 instance of xs:integer, 'x' instance of xs:integer, (1, 2) instance of xs:integer+, () instance of empty-sequence(), //book instance of element()*",
      ['xs:boolean true', 'xs:boolean false', 'xs:boolean true', 'xs:boolean true', 'xs:boolean true'],
    ],
    [
      "'1' cast as xs:integer, () cast as xs:integer?, 'x' castable as xs:integer, '1' castable as xs:integer, 1 treat as xs:integer, xs:boolean('1')",
      ['xs:integer 1', 'xs:boolean false', 'xs:boolean true', 'xs:integer 1', 'xs:boolean true'],
    ],
    [
      'map {} instance of map(xs:string, xs:integer), [1] instance of array(xs:integer), upper-case#1 instance of function(xs:string?) as xs:string',
      ['xs:boolean true', 'xs:boolean true', 'xs:boolean true'],
    ],
    ['1 treat as xs:string', { code: 'XPDY0050' }],
    ["'x' cast as xs:integer", { code: 'FORG0001' }],
    ['() cast as xs:integer', { code: 'XPTY0004' }],
  ],
  async: [
    [
      "for $name in ('feed', 'books') return doc($name || '.xml')/*/name(), let $doc := doc('fe' || 'ed.xml') return $doc//atom:entry[1]/atom:title/string()",
      ['xs:string feed', 'xs:string library', 'xs:string One'],
    ],
    [
      "if (doc-available('feed' || '.xml')) then doc('fe' || 'ed.xml')//atom:entry ! string(@*:id) else (), some $name in ('x', 'feed') satisfies doc-available($name || '.xml')",
      ['xs:string e1', 'xs:string e2', 'xs:boolean true'],
    ],
    [
      "every $name in ('books', 'feed') satisfies doc($name || '.xml')/*, ('feed', 'books') ! doc(. || '.xml')/*/local-name(), //book[doc-available(@id || '.xml')]",
      ['xs:boolean true', 'xs:string feed', 'xs:string library'],
    ],
    [
      "function($uri) { doc($uri)/*/name() }('feed.xml'), //book[1]/doc('fe' || 'ed.xml')/*/name(), doc('fe' || 'ed.xml')/* and true(), //magazine or doc('fe' || 'ed.xml')/*",
      ['xs:string feed', 'xs:string feed', 'xs:boolean true', 'xs:boolean true'],
    ],
    [
      "concat(//book[1]/@id, (doc('feed.xml')//atom:title)[1]), (doc('books.xml'), doc('fe' || 'ed.xml'))[2]/*/name(), for-each(('feed', 'books'), function($n) { doc($n || '.xml')/*/name() })",
      ['xs:string b1News', 'xs:string feed', 'xs:string feed', 'xs:string library'],
    ],
    ["doc('mis' || 'sing.xml')", { code: 'FODC0002' }],
  ],
  'more forms': [
    [
      "count(if (true()) then (1, 2) else ()), boolean(if (//book) then 1 else 0), string(if (true()) then 'x' else 'y'), (if (true()) then (1, 2, 3) else ())[2]",
      ['xs:integer 2', 'xs:boolean true', 'xs:string x', 'xs:integer 2'],
    ],
    [
      "count(let $x := (1, 2) return $x), head(let $x := 1 return $x), count(.), count(1), exists('a'), //book[exists(//ref)] ! string(@id), //book[@id = tokenize('b1 b3')] ! string(@id)",
      [
        'xs:integer 2',
        'xs:integer 1',
        'xs:integer 1',
        'xs:integer 1',
        'xs:boolean true',
        'xs:string b1',
        'xs:string b2',
      ].concat(['xs:string b3', 'xs:string b1', 'xs:string b3']),
    ],
    [
      "function($a as xs:integer) as xs:integer { $a * 2 }(2), 1 (: a (: nested :) comment :) + 1, Q{http://www.w3.org/2005/xpath-functions}true(), xs:untypedAtomic('1') = 1, xs:untypedAtomic('2024-01-01') = xs:date('2024-01-01')",
      ['xs:integer 4', 'xs:integer 2', 'xs:boolean true', 'xs:boolean true', 'xs:boolean true'],
    ],
    ["function($a as xs:integer) { $a }('x')", { code: 'XPTY0004' }],
    ["//@year = xs:dayTimeDuration('PT1H')", { code: 'FORG0001' }],
  ],
  'more types': [
    [
      `//book instance of element(book, xs:untyped)*, //@id instance of attribute(id, xs:untypedAtomic)+, (/) instance of document-node(element(*)),
       //comment() instance of comment(), //processing-instruction() instance of processing-instruction(shelf), //text() instance of text()+,
       /library/namespace::dc instance of namespace-node(), count(xs:NMTOKENS('a b'))`,
      Array.from({ length: 7 }, () => 'xs:boolean true').concat(['xs:integer 2']),
    ],
    [
      "upper-case#1 instance of function(xs:string) as item()*, map {'a': 1} instance of function(xs:anyAtomicType) as item()*, [1] instance of function(xs:integer) as item()*, xs:integer#1 instance of function(xs:anyAtomicType?) as xs:integer?",
      Array.from({ length: 4 }, () => 'xs:boolean true'),
    ],
    ['1 instance of xs:nope', { code: 'XPST0051' }],
    ['1 instance of fn:string', { code: 'XPST0051' }],
  ],
  'more async': [
    [
      "(1, 2, 3)[if (doc-available('fe' || 'ed.xml')) then 2 else 0], //book//@*[doc-available(. || '.xml')], //book/ref[doc('fe' || 'ed.xml')] ! string(@to), //book ! following-sibling::book[1] ! string(@id)",
      ['xs:integer 2', 'xs:string b1 b2', 'xs:string b2', 'xs:string b3'],
    ],
  ],
  'function types': [
    [
      'for-each((1, 2), string#1), filter((1, 0), boolean#1), sort((2, 1), (), function($x as xs:integer) as xs:integer { -$x }), map:for-each(map {1: 2}, function($k as xs:integer, $v as xs:integer) as xs:integer { $k + $v })',
      ['xs:string 1', 'xs:string 2', 'xs:integer 1', 'xs:integer 2', 'xs:integer 1', 'xs:integer 3'],
    ],
    [
      "array:for-each([1], function($m as item()*) as map(*) { map {} }), apply(function($a as node()?) as xs:boolean { exists($a) }, [//em]), for-each-pair((1, 2), ('a', 'b'), concat#2)",
      ['[map{}]', 'xs:boolean true', 'xs:string 1a', 'xs:string 2b'],
    ],
    ["filter((1, 2), function($n) { 'yes' })", { code: 'XPTY0004' }],
  ],
};
