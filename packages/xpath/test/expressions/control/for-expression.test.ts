import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

describe('a for expression', () => {
  it('gives the body for each combination of its bindings, each in scope for those after it', () => {
    expectOutcomes(
      [
        ['for $a in (1, 2) return $a', 'xs:integer 1, xs:integer 2'],
        [
          'for $a in (1, 2), $b in (3, 4) return ($a, $b)',
          'xs:integer 1, xs:integer 3, xs:integer 1, xs:integer 4, xs:integer 2, xs:integer 3, xs:integer 2, xs:integer 4',
        ],
        ['for $a in () return 1', ''],
        ['for $b in //book return $b/@id', 'attribute id #0, attribute id #2'],
        ['for $b in //book, $p in $b/price return string($p)', 'xs:string 12, xs:string 8.5'],
        ['for $a in (1, 2) return for $a in (3) return $a', 'xs:integer 3, xs:integer 3'],
        ['for $a in $numbers return ($a, $a)', 'xs:double 5, xs:double 5, xs:double 6, xs:double 6'],
      ],
      { variables: { numbers: doubles(5, 6) } }
    );
  });

  it('reads what its bindings and its body read, and takes the variable out of scope after it', () => {
    expect(built('for $a in . return 1').reads).toBe(built('.').reads);
    expectOutcomes([['(for $a in 1 return $a, $a)', 'error XPST0008']]);
  });

  it('awaits its bindings and its body, for each combination in turn', async () => {
    await expectResourceOutcomes([
      ['for $n in doc("u:" || "a.xml")//n return doc("u:" || $n || ".xml")/x/string()', '1, 2', '1, 2'],
      ['for $n in (1, 2), $m in doc("u:" || "a.xml")//n return $n * $m', '1, 2, 2, 4', '1, 2, 2, 4'],
      ['for $n in doc("u:" || "a.xml")//none return 1', '', ''],
      ['for $n in (1, 2) return doc("u:" || $n || ".xml")/x/string()', '1, 2', '1, 2'],
      ['for $n in doc("u:" || "a.xml")//n return error()', 'error FOER0000', 'error FOER0000'],
    ]);
  });

  it('evaluates a part of its body that is not async', async () => {
    await expectResourceOutcomes([
      ['for $n in doc("u:" || "a.xml")//n return $n = 1 and $n = 1', 'true, false', 'true, false'],
      ['for $n in doc("u:" || "a.xml")//n return $n = 9 or $n = 2', 'false, true', 'false, true'],
      ['for $n in doc("u:" || "a.xml")//n return (if ($n = 1) then "a" else "b")', 'a, b', 'a, b'],
      ['for $n in doc("u:" || "a.xml")//n return (let $x := $n return string($x))', '1, 2', '1, 2'],
      ['for $n in doc("u:" || "a.xml")//n return (some $y in (1, 2) satisfies $y = $n)', 'true, true', 'true, true'],
      [
        'for $n in doc("u:" || "a.xml")//n return ($n = 1 and $n = 1, $n = 9 or $n = 2)',
        'true, false, false, true',
        'true, false, false, true',
      ],
      ['for $n in doc("u:" || "a.xml")//n return ((1, 2) ! (. + $n))', '2, 3, 3, 4', '2, 3, 3, 4'],
      ['for $n in doc("u:" || "a.xml")//n return (1, 2)[. = $n]', '1, 2', '1, 2'],
      ['for $n in doc("u:" || "a.xml")//n return (for $m in (1, 2) return $m + $n)', '2, 3, 3, 4', '2, 3, 3, 4'],
      ['for $n in doc("u:" || "a.xml")//n return $n/../n[1]/string()', '1, 1', '1, 1'],
      ['for $n in doc("u:" || "a.xml")//n return $n/string-length()', '1, 1', '1, 1'],
    ]);
  });
});
