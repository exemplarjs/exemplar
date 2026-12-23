import type { Cases } from './case.ts';

/** A collation that ignores case and accents. */
const PRIMARY = "'http://www.w3.org/2013/collation/UCA?strength=primary'";

/** The functions of the groups a lean compiler loads: date and time, formatting, regular expressions, higher-order functions, maps, arrays, JSON, resources and serialization. */
export const GROUP_CASES: Cases = {
  'date and time': [
    [
      `years-from-duration(xs:yearMonthDuration('P20Y15M')), months-from-duration(xs:yearMonthDuration('P20Y15M')),
       days-from-duration(xs:dayTimeDuration('P3DT10H')), hours-from-duration(xs:dayTimeDuration('P3DT10H')),
       minutes-from-duration(xs:dayTimeDuration('-P5DT12H30M')), seconds-from-duration(xs:dayTimeDuration('PT12.5S'))`,
      ['xs:integer 21', 'xs:integer 3', 'xs:integer 3', 'xs:integer 10', 'xs:integer -30', 'xs:decimal 12.5'],
    ],
    [
      `xs:dateTime('1999-05-31T13:20:00-05:00') ! (year-from-dateTime(.), month-from-dateTime(.), day-from-dateTime(.),
       hours-from-dateTime(.), minutes-from-dateTime(.), seconds-from-dateTime(.), timezone-from-dateTime(.))`,
      ['xs:integer 1999', 'xs:integer 5', 'xs:integer 31', 'xs:integer 13', 'xs:integer 20', 'xs:decimal 0'].concat([
        'xs:dayTimeDuration -PT5H',
      ]),
    ],
    [
      `xs:date('1999-05-31+02:00') ! (year-from-date(.), month-from-date(.), day-from-date(.), timezone-from-date(.))`,
      ['xs:integer 1999', 'xs:integer 5', 'xs:integer 31', 'xs:dayTimeDuration PT2H'],
    ],
    [
      `xs:time('13:20:10.5-05:00') ! (hours-from-time(.), minutes-from-time(.), seconds-from-time(.), timezone-from-time(.))`,
      ['xs:integer 13', 'xs:integer 20', 'xs:decimal 10.5', 'xs:dayTimeDuration -PT5H'],
    ],
    [
      `dateTime(xs:date('1999-12-31'), xs:time('12:00:00')), adjust-dateTime-to-timezone(xs:dateTime('2002-03-07T10:00:00-05:00')),
       adjust-dateTime-to-timezone(xs:dateTime('2002-03-07T10:00:00-05:00'), ())`,
      ['xs:dateTime 1999-12-31T12:00:00', 'xs:dateTime 2002-03-07T16:00:00+01:00', 'xs:dateTime 2002-03-07T10:00:00'],
    ],
    [
      `adjust-date-to-timezone(xs:date('2002-03-07')), adjust-date-to-timezone(xs:date('2002-03-07-07:00'), xs:dayTimeDuration('-PT10H')),
       adjust-time-to-timezone(xs:time('10:00:00')), adjust-time-to-timezone(xs:time('10:00:00-07:00'), xs:dayTimeDuration('PT10H'))`,
      ['xs:date 2002-03-07+01:00', 'xs:date 2002-03-06-10:00', 'xs:time 10:00:00+01:00', 'xs:time 03:00:00+10:00'],
    ],
    [
      'current-dateTime(), current-date(), current-time(), implicit-timezone()',
      ['xs:dateTimeStamp 2026-11-28T11:15:30.25+01:00', 'xs:date 2026-11-28+01:00', 'xs:time 11:15:30.25+01:00'].concat(
        ['xs:dayTimeDuration PT1H']
      ),
    ],
    ["parse-ietf-date('Wed, 06 Jun 1994 07:29:35 GMT')", ['xs:dateTime 1994-06-06T07:29:35Z']],
    [
      "adjust-dateTime-to-timezone(xs:dateTime('2002-03-07T10:00:00'), xs:dayTimeDuration('PT15H'))",
      { code: 'FODT0003' },
    ],
    ["parse-ietf-date('nonsense')", { code: 'FORG0010' }],
  ],
  formatting: [
    [
      "format-integer(1234, '#,##0'), format-integer(3, 'I'), format-integer(14, '1;o', 'en'), format-integer(123, 'w')",
      ['xs:string 1,234', 'xs:string III', 'xs:string 14th', 'xs:string one hundred and twenty-three'],
    ],
    [
      "format-number(1234.5, '#,##0.00'), format-number(0.25, '0%'), format-number(1234.5, '#.##0,00', 'de')",
      ['xs:string 1,234.50', 'xs:string 25%', 'xs:string 1.234,50'],
    ],
    [
      `format-dateTime(xs:dateTime('2002-12-31T15:58:45.762+02:00'), '[Y0001]-[M01]-[D01] [H01]:[m01]:[s01].[f001] [Z]'),
       format-dateTime(xs:dateTime('2002-12-31T15:58:45'), '[FNn], [D1o] [MNn] [Y]', 'en', (), ())`,
      ['xs:string 2002-12-31 15:58:45.762 +02:00', 'xs:string Tuesday, 31st December 2002'],
    ],
    [
      `format-date(xs:date('2002-12-31'), '[D]/[M]/[Y]'), format-date(xs:date('2002-12-31'), '[MNn,*-3]', 'en', (), ()),
       format-time(xs:time('15:58:45'), '[H01]:[m01]'), format-time(xs:time('15:58:45'), '[H01]:[m01]:[s01]', 'en', (), ())`,
      ['xs:string 31/12/2002', 'xs:string Dec', 'xs:string 15:58', 'xs:string 15:58:45'],
    ],
    ["format-integer(1, '')", { code: 'FODF1310' }],
    ["format-number(1, '#.#.#')", { code: 'FODF1310' }],
    ["format-number(1, '0', 'nope')", { code: 'FODF1280' }],
    ["format-date(xs:date('2002-12-31'), '[H]')", { code: 'FOFD1350' }],
  ],
  'regular expressions': [
    [
      "matches('abracadabra', 'bra'), matches('Abc', '^a', 'i'), replace('abracadabra', 'bra', '*'), replace('AAA', 'a', 'b', 'i')",
      ['xs:boolean true', 'xs:boolean true', 'xs:string a*cada*', 'xs:string bbb'],
    ],
    [
      "tokenize(' a  b '), tokenize('a,b,,c', ','), tokenize('aXbxc', 'x', 'i')",
      ['xs:string a', 'xs:string b', 'xs:string a', 'xs:string b', 'xs:string ', 'xs:string c'].concat([
        'xs:string a',
        'xs:string b',
        'xs:string c',
      ]),
    ],
    [
      String.raw`analyze-string('a1b22', '\d+')/* ! (local-name() || '=' || .), analyze-string('A1', '[a-z]', 'i')/fn:match/string()`,
      ['xs:string non-match=a', 'xs:string match=1', 'xs:string non-match=b', 'xs:string match=22', 'xs:string A'],
    ],
    [
      // The last two code points of planes 15 and 16 are in Unicode's blocks, not in the one XSD named (XSD 1.1 Part 2 §G.4.2.3).
      String.raw`(57344, 983040, 1048573, 1048574, 1114109, 1114110) ! matches(codepoints-to-string(.), '\p{IsPrivateUse}')`,
      [
        'xs:boolean true',
        'xs:boolean true',
        'xs:boolean true',
        'xs:boolean false',
        'xs:boolean true',
        'xs:boolean false',
      ],
    ],
    ["matches('a', '(')", { code: 'FORX0002' }],
    ["matches('a', 'a', 'k')", { code: 'FORX0001' }],
    ["replace('a', '', 'b')", { code: 'FORX0003' }],
    ["replace('a', 'a', '$')", { code: 'FORX0004' }],
  ],
  'higher-order functions': [
    [
      "function-lookup(xs:QName('fn:upper-case'), 1)('a'), function-name(upper-case#1), function-arity(substring#3)",
      ['xs:string A', 'xs:QName fn:upper-case', 'xs:integer 3'],
    ],
    [
      'for-each(1 to 3, function($n) { $n * 2 }), filter(1 to 6, function($n) { $n mod 2 = 0 })',
      ['xs:integer 2', 'xs:integer 4', 'xs:integer 6', 'xs:integer 2', 'xs:integer 4', 'xs:integer 6'],
    ],
    [
      "fold-left(1 to 4, 0, function($sum, $n) { $sum + $n }), fold-right(('a', 'b', 'c'), '', concat#2)",
      ['xs:integer 10', 'xs:string abc'],
    ],
    [
      "for-each-pair((1, 2), (10, 20), function($a, $b) { $a + $b }), apply(concat#3, ['a', 'b', 'c'])",
      ['xs:integer 11', 'xs:integer 22', 'xs:string abc'],
    ],
    [
      `sort((3, 1, 2)), sort(('b', 'A', 'a'), ${PRIMARY}), sort((1, -3, 2), (), abs#1)`,
      ['xs:integer 1', 'xs:integer 2', 'xs:integer 3', 'xs:string A', 'xs:string a', 'xs:string b'].concat([
        'xs:integer 1',
        'xs:integer 2',
        'xs:integer -3',
      ]),
    ],
    [
      `random-number-generator(42)?number eq random-number-generator(42)?number, random-number-generator()?number lt 1,
       count(random-number-generator(1)?permute(1 to 5)), random-number-generator(1)?next()?number ge 0`,
      ['xs:boolean true', 'xs:boolean true', 'xs:integer 5', 'xs:boolean true'],
    ],
    ["function-lookup(xs:QName('fn:nope'), 1)", []],
    ["apply(concat#3, ['a'])", { code: 'FOAP0001' }],
  ],
  maps: [
    [
      "map:merge((map {'a': 1}, map {'a': 2, 'b': 3})), map:merge((map {'a': 1}, map {'a': 2}), map {'duplicates': 'combine'})",
      ['map{xs:string a: xs:integer 1, xs:string b: xs:integer 3}', 'map{xs:string a: (xs:integer 1, xs:integer 2)}'],
    ],
    [
      "map {'a': 1, 'b': 2} ! (map:size(.), map:keys(.) => sort(), map:contains(., 'a'), map:get(., 'b'))",
      ['xs:integer 2', 'xs:string a', 'xs:string b', 'xs:boolean true', 'xs:integer 2'],
    ],
    [
      "map:find([map {'k': 1}, map {'k': 2}], 'k'), map:put(map {}, 'x', 1), map:entry('k', (1, 2)), map:remove(map {'a': 1, 'b': 2}, 'a')",
      [
        '[xs:integer 1, xs:integer 2]',
        'map{xs:string x: xs:integer 1}',
        'map{xs:string k: (xs:integer 1, xs:integer 2)}',
        'map{xs:string b: xs:integer 2}',
      ],
    ],
    ["map:for-each(map {'a': 1}, function($key, $value) { $key || $value })", ['xs:string a1']],
    ["map:merge((map {'a': 1}, map {'a': 2}), map {'duplicates': 'reject'})", { code: 'FOJS0003' }],
  ],
  arrays: [
    [
      "array:size(['a', 'b']), array:get(['a', 'b'], 2), array:put(['a', 'b'], 1, 'c'), array:append([1], 2)",
      ['xs:integer 2', 'xs:string b', '[xs:string c, xs:string b]', '[xs:integer 1, xs:integer 2]'],
    ],
    [
      'array:subarray([1, 2, 3], 2), array:subarray([1, 2, 3], 1, 2), array:remove([1, 2, 3], (1, 3)), array:insert-before([1, 3], 2, 2)',
      ['[xs:integer 2, xs:integer 3]', '[xs:integer 1, xs:integer 2]', '[xs:integer 2]'].concat([
        '[xs:integer 1, xs:integer 2, xs:integer 3]',
      ]),
    ],
    [
      'array:head([1, 2]), array:tail([1, 2]), array:reverse([1, 2]), array:join(([1], [2, 3]))',
      ['xs:integer 1', '[xs:integer 2]', '[xs:integer 2, xs:integer 1]', '[xs:integer 1, xs:integer 2, xs:integer 3]'],
    ],
    [
      'array:for-each([1, 2], function($m) { $m * 10 }), array:filter([1, 2, 3], function($m) { $m > 1 })',
      ['[xs:integer 10, xs:integer 20]', '[xs:integer 2, xs:integer 3]'],
    ],
    [
      "array:fold-left([1, 2, 3], 0, function($sum, $m) { $sum + $m }), array:fold-right(['a', 'b'], '', concat#2)",
      ['xs:integer 6', 'xs:string ab'],
    ],
    ['array:for-each-pair([1, 2], [3, 4], function($a, $b) { $a * $b })', ['[xs:integer 3, xs:integer 8]']],
    [
      `array:sort([3, 1, 2]), array:sort(['b', 'A'], ${PRIMARY}), array:sort([1, -3, 2], (), abs#1), array:flatten(([1, [2, 3]], 4))`,
      ['[xs:integer 1, xs:integer 2, xs:integer 3]', '[xs:string A, xs:string b]']
        .concat(['[xs:integer 1, xs:integer 2, xs:integer -3]'])
        .concat(['xs:integer 1', 'xs:integer 2', 'xs:integer 3', 'xs:integer 4']),
    ],
    ['array:get([1], 2)', { code: 'FOAY0001' }],
    ['array:subarray([1], 1, -1)', { code: 'FOAY0002' }],
  ],
  JSON: [
    [
      `parse-json('{"a":[1,true,null]}'), parse-json('{"a":1,"a":2}', map {'duplicates': 'use-first'})`,
      ['map{xs:string a: [xs:double 1, xs:boolean true, ()]}', 'map{xs:string a: xs:double 1}'],
    ],
    [
      `json-to-xml('[true]')//* ! local-name(), json-to-xml('{"a":1,"a":2}', map {'duplicates': 'retain'})//fn:number ! string(@key)`,
      ['xs:string array', 'xs:string boolean', 'xs:string a', 'xs:string a'],
    ],
    [
      `xml-to-json(json-to-xml('{"a":[1,"x"]}')), xml-to-json(json-to-xml('[]'), map {'indent': false()})`,
      ['xs:string {"a":[1,"x"]}', 'xs:string []'],
    ],
    ["parse-json('{')", { code: 'FOJS0001' }],
    [`json-to-xml('{"a":1,"a":2}', map {'duplicates': 'reject'})`, { code: 'FOJS0003' }],
    ["xml-to-json(parse-xml('<x/>'))", { code: 'FOJS0006' }],
  ],
  resources: [
    [
      "doc('books.xml') is /, doc('feed.xml')/atom:feed/atom:title/string(), doc-available('broken.xml'), doc-available('feed.xml')",
      ['xs:boolean true', 'xs:string News', 'xs:boolean false', 'xs:boolean true'],
    ],
    [
      "parse-xml('<a b=\"1\"/>')/a/@b/string(), count(parse-xml-fragment('x<y/>z')/node())",
      ['xs:string 1', 'xs:integer 3'],
    ],
    [
      `string-length(unparsed-text('notes.txt')), count(string-to-codepoints(unparsed-text('notes.txt'))[. = 13]),
       unparsed-text('latin.txt', 'iso-8859-1'), unparsed-text-lines('notes.txt'), unparsed-text-lines('latin.txt', 'iso-8859-1')`,
      ['xs:integer 35', 'xs:integer 1', 'xs:string café', 'xs:string first line', 'xs:string second line'].concat([
        'xs:string third line',
        'xs:string café',
      ]),
    ],
    [
      "unparsed-text-available('notes.txt'), unparsed-text-available('missing.txt', 'utf-8')",
      ['xs:boolean true', 'xs:boolean false'],
    ],
    [
      "json-doc('config.json')?name, json-doc('config.json', map {'duplicates': 'use-first'})?version",
      ['xs:string exemplar', 'xs:double 3'],
    ],
    [
      "collection() ! name(*), collection('mixed'), uri-collection(), uri-collection('shelf')",
      ['xs:string library', 'xs:string feed', 'document', 'xs:string loose']
        .concat(['xs:anyURI http://example.com/data/books.xml', 'xs:anyURI http://example.com/data/feed.xml'])
        .concat(['xs:anyURI http://example.com/data/books.xml', 'xs:anyURI http://example.com/data/feed.xml']),
    ],
    ["doc('broken.xml')", { code: 'FODC0002' }],
    ["doc('missing.xml')", { code: 'FODC0002' }],
    ["unparsed-text('missing.txt')", { code: 'FOUT1170' }],
    ["unparsed-text('latin.txt')", { code: 'FOUT1190' }],
    ["json-doc('notes.txt')", { code: 'FOJS0001' }],
    ["parse-xml('<a')", { code: 'FODC0006' }],
    ["collection('urn:none')", { code: 'FODC0002' }],
  ],
  serialization: [
    [
      "serialize(//book[2]/dc:title), serialize(map {'a': [1, true()]}, map {'method': 'json'})",
      ['xs:string <dc:title xmlns:dc="http://purl.org/dc/elements/1.1/">Emma</dc:title>', 'xs:string {"a":[1,true]}'],
    ],
    [
      "serialize(//tags, map {'method': 'text', 'item-separator': '|'}), serialize((1, 'a'), map {'method': 'adaptive', 'item-separator': ' '})",
      ['xs:string sf classic|romance classic|fantasy', 'xs:string 1 "a"'],
    ],
    [
      "serialize(parse-xml('<html><body><br/></body></html>'), map {'method': 'html'})",
      ['xs:string <!DOCTYPE html><html><body><br></body></html>'],
    ],
    ["serialize(map {}, map {'method': 'xml'})", { code: 'SENR0001' }],
    ["serialize(1, map {'method': 'nope'})", { code: 'SEPM0016' }],
  ],
  'more formatting': [
    [
      "format-integer(21, 'Ww;o'), format-integer(5, 'W'), format-integer(100, 'w;o'), format-number(12345, '0.00e0')",
      ['xs:string Twenty-First', 'xs:string FIVE', 'xs:string one hundredth', 'xs:string 1.23e4'],
    ],
    [
      "format-date(xs:date('2024-03-01'), '[d] [W] [FN,*-3] [MN,*-3]'), format-time(xs:time('10:00:00Z'), '[ZZ]'), format-time(xs:time('10:00:00-05:00'), '[ZZ] [z]')",
      ['xs:string 61 9 FRI MAR', 'xs:string Z', 'xs:string R GMT-05:00'],
    ],
    [
      "format-date(xs:date('2024-01-01'), '[MNn]', 'de', 'AD', 'DE'), format-date(xs:date('2024-01-01'), '[MNn]', 'xx', (), ())",
      ['xs:string Januar', 'xs:string [Language: en]January'],
    ],
    ["format-date(xs:date('2024-01-01'), '[Y')", { code: 'FOFD1340' }],
  ],
  'more higher-order functions': [
    [
      "for-each(('a', 'b'), function($s as xs:string) { upper-case($s) }), xs:integer#1('5'), function-lookup(xs:QName('xs:date'), 1)('2024-01-01')",
      ['xs:string A', 'xs:string B', 'xs:integer 5', 'xs:date 2024-01-01'],
    ],
    [
      "let $f := substring#3 return $f(?, 2, 1)('abc'), map:merge((map {'a': 1}, map {'a': 2}), map {'duplicates': 'use-last'})?a, replace('abc', '(b)', '[$1]')",
      ['xs:string b', 'xs:integer 2', 'xs:string a[b]c'],
    ],
    [
      "fold-left(('feed', 'books'), (), function($names, $name) { ($names, doc($name || '.xml')/*/name()) }), fold-right(('feed', 'books'), (), function($name, $names) { ($names, doc($name || '.xml')/*/name()) })",
      ['xs:string feed', 'xs:string library', 'xs:string library', 'xs:string feed'],
    ],
    ['for-each(1, function($s as xs:string) { $s })', { code: 'XPTY0004' }],
  ],
  'more JSON': [
    [
      String.raw`string-length(parse-json('"a\tb"', map {'escape': true()})), parse-json('"\uD800"', map {'fallback': function($s) { '?' }}), string-to-codepoints(parse-json('"A\n"'))`,
      ['xs:integer 4', 'xs:string ?', 'xs:integer 65', 'xs:integer 10'],
    ],
    [
      String.raw`xml-to-json(parse-xml('<string xmlns="http://www.w3.org/2005/xpath-functions" escaped="true">a\nb</string>'))`,
      [String.raw`xs:string "a\nb"`],
    ],
    [String.raw`parse-json('"x"', map {'escape': true(), 'fallback': function($s) { $s }})`, { code: 'FOJS0005' }],
    [
      String.raw`xml-to-json(parse-xml('<string xmlns="http://www.w3.org/2005/xpath-functions" escaped="true">a\qb</string>'))`,
      { code: 'FOJS0007' },
    ],
    ["parse-json('1', map {'liberal': 'yes'})", { code: 'XPTY0004' }],
  ],
  'more serialization': [
    [
      "serialize((1.5e0, xs:date('2024-01-01'), map {'a': [1, 'x']}, upper-case#1, //book[2]/@id, //em, true()), map {'method': 'adaptive'})",
      [
        'xs:string 1.5e0\nxs:date("2024-01-01")\nmap{"a":[1,"x"]}\nfn:upper-case#1\nid="b2"\n<em xmlns:dc="http://purl.org/dc/elements/1.1/">desert</em>\ntrue()',
      ],
    ],
    [
      "serialize(parse-xml('<a><b>x</b></a>'), map {'omit-xml-declaration': false(), 'indent': true(), 'cdata-section-elements': QName('', 'b')})",
      ['xs:string <?xml version="1.0" encoding="UTF-8"?>\n<a>\n  <b><![CDATA[x]]></b>\n</a>'],
    ],
    [
      `serialize('abc', parse-xml('<output:serialization-parameters xmlns:output="http://www.w3.org/2010/xslt-xquery-serialization"><output:method value="text"/><output:use-character-maps><output:character-map character="a" map-string="A"/></output:use-character-maps></output:serialization-parameters>')/*),
       serialize('abc', map {'method': 'text', 'use-character-maps': map {'b': 'B'}}), serialize(//em/text()), serialize(//em, map {'method': 'json'})`,
      [
        'xs:string Abc',
        'xs:string aBc',
        'xs:string desert',
        String.raw`xs:string "<em xmlns:dc=\"http:\/\/purl.org\/dc\/elements\/1.1\/\">desert<\/em>"`,
      ],
    ],
    ["serialize(1, map {'method': QName('urn:x', 'm')})", { code: 'SEPM0016' }],
    ["serialize(1, map {'indent': 'maybe'})", { code: 'XPTY0004' }],
  ],
  'markup output': [
    [
      "serialize(parse-xml('<html xmlns=\"http://www.w3.org/1999/xhtml\"><head><title>t</title></head><body><br/><script>a &lt; b</script></body></html>'), map {'method': 'xhtml', 'omit-xml-declaration': false(), 'standalone': true()})",
      [
        'xs:string <?xml version="1.0" encoding="UTF-8" standalone="yes"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><meta http-equiv="Content-Type" content="text/html; charset=UTF-8" /><title>t</title></head><body><br /><script>a &lt; b</script></body></html>',
      ],
    ],
    [
      "serialize(parse-xml('<html><body><p>a<![CDATA[<b>]]></p><script>1 &lt; 2</script></body></html>'), map {'method': 'html', 'indent': true(), 'html-version': 4.0})",
      ['xs:string <html>\n  <body><p>a&lt;b&gt;</p><script>1 < 2</script></body>\n</html>'],
    ],
  ],
};
