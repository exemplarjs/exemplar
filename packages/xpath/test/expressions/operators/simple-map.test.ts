import { describe, expect, it } from 'vitest';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a simple map', () => {
  it('evaluates its right side for each item of its left, in order', () => {
    expectOutcomes(
      [
        ['(1, 2) ! (. * 2)', 'xs:integer 2, xs:integer 4'],
        ['//book ! @id', 'attribute id #0, attribute id #2'],
        ['//book ! string(@id)', 'xs:string b1, xs:string b2'],
        ['//book ! position()', 'xs:integer 1, xs:integer 2'],
        ['//book ! last()', 'xs:integer 2, xs:integer 2'],
        ['(1, 2) ! (3, 4)', 'xs:integer 3, xs:integer 4, xs:integer 3, xs:integer 4'],
        ['() ! 1', ''],
        ['(1, 2) ! ()', ''],
        ['$numbers ! string()', 'xs:string 5, xs:string 6'],
        ['//book ! price ! number()', 'xs:double 12, xs:double 8.5'],
        ['(//book ! local-name()) = "book"', 'xs:boolean true'],
        ['$numbers ! string-length()', 'xs:integer 1, xs:integer 1'],
        ['(2, 1) ! //book[position() = current-date() ! 1]', 'error XPTY0020'],
      ],
      SETTING
    );
  });

  it('gives a function item made on its right side the focus it was made in', () => {
    expectOutcomes(
      [
        ['(//book/@id ! string#0) ! .()', 'xs:string b1, xs:string b2'],
        ['(//book ! position#0) ! .()', 'xs:integer 1, xs:integer 2'],
        ['(//book ! last#0) ! .()', 'xs:integer 2, xs:integer 2'],
        ['($numbers ! function-lookup(xs:QName("fn:string"), 0)) ! .()', 'xs:string 5, xs:string 6'],
        ['(//book ! lang(?)) ! .("en")', 'xs:boolean false, xs:boolean false'],
        ['for $name in //book ! local-name#0 return $name()', 'xs:string book, xs:string book'],
      ],
      SETTING
    );
  });

  it('raises the errors of its sides', () => {
    expectOutcomes(
      [
        ['(1, 2) ! @id', 'error XPTY0020'],
        ['//book ! error()', 'error FOER0000'],
      ],
      SETTING
    );
  });

  it('builds its right side with an item of its left as the focus', () => {
    expect(built('a ! string-length(.)').type.atomicType?.toString()).toBe('xs:integer');
    expect(built('a ! .').type).toMatchObject({ items: 'nodes', cardinality: 'many' });
    expect(built('. ! a').reads).toBe(built('.').reads);
  });

  it('awaits its left side, and its right side for each item', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")//n ! doc("u:" || . || ".xml")/x/string()', '1, 2', '1, 2'],
      ['(1, 2) ! doc("u:" || . || ".xml")/x/string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")//n ! string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")//none ! doc("u:" || . || ".xml")', '', ''],
      ['(1, 2) ! doc("u:" || position() || ".xml")/x/string()', '1, 2', '1, 2'],
      ['(1, 2) ! (doc("u:" || . || ".xml")/x/string(), string-join(("a", "b")))', '1, ab, 2, ab', '1, ab, 2, ab'],
    ]);
  });
});
