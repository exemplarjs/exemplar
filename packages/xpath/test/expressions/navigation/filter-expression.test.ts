import { describe, it } from 'vitest';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1"><y/></x><x n="2"/><x n="3"/></r>');
const SETTING = { contextItem: TREE, variables: { numbers: doubles(5, 6, 7), one: doubles(4) } };

describe('a filter', () => {
  it('keeps the item at a literal position, reading the base no further', () => {
    expectOutcomes(
      [
        ['(//x)[1]', 'element x #2'],
        ['(//x)[2]', 'element x #4'],
        ['(//x)[9]', ''],
        ['(//x)[0]', ''],
        ['$numbers[2]', 'xs:double 6'],
        ['$numbers[4]', ''],
        ['$one[1]', 'xs:double 4'],
        ['(//x/@n)[3]', 'attribute n #2'],
      ],
      SETTING
    );
  });

  it('keeps the last item, the items a condition holds for, and those a positional predicate keeps', () => {
    expectOutcomes(
      [
        ['(//x)[last()]', 'element x #5'],
        ['$numbers[last()]', 'xs:double 7'],
        ['(//none)[last()]', ''],
        ['(//x)[y]', 'element x #2'],
        ['(//x)[@n = 2]', 'element x #4'],
        ['$numbers[. = 6]', 'xs:double 6'],
        ['(//x)[position() > 1]', 'element x #4, element x #5'],
        ['$numbers[position() = last()]', 'xs:double 7'],
        ['$numbers[.]', ''],
        ['(//x)[1][@n = 1]', 'element x #2'],
      ],
      SETTING
    );
  });

  it("keeps the item at a position among those a condition holds for, testing no further (exemplar's choice)", () => {
    expectOutcomes(
      [
        ['(//x)[@n > 1][1]', 'element x #4'],
        ['(//x)[@n > 1][2]', 'element x #5'],
        ['(//x)[@n > 1][3]', ''],
        ['$numbers[. > 5][2]', 'xs:double 7'],
        ['$numbers[. > 9][1]', ''],
        ['(//x)[2][1]', 'element x #4'],
        ['$numbers[position() > 1][1]', 'xs:double 6'],
        ['$numbers[if (position() = 3) then error() else true()][2]', 'xs:double 6'],
        ['(//x)[boolean(if (@n = 3) then error() else true())][2]', 'element x #4'],
        ['$numbers[boolean(if (. = 7) then error() else true())][1]', 'xs:double 5'],
        ['(//x)[boolean(if (@n = 3) then error() else true())][3]', 'error FOER0000'],
      ],
      SETTING
    );
  });

  it("gives its effective boolean value from the items that pass until two do, testing no further (exemplar's choice)", () => {
    expectOutcomes(
      [
        ['boolean((//x)[boolean(if (@n = 3) then error() else true())])', 'xs:boolean true'],
        ['boolean($numbers[. > 6])', 'xs:boolean true'],
        ['boolean($numbers[. > 5])', 'error FORG0006'],
        ['boolean((//x)[1][@n = 2])', 'xs:boolean false'],
      ],
      SETTING
    );
  });

  it('awaits its base, and its predicate for each item', async () => {
    await expectResourceOutcomes([
      ['(doc("u:" || "a.xml")/a/n)[. = doc("u:" || "2.xml")/x]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[2 = doc("u:" || . || ".xml")/x]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[doc("u:" || position() || ".xml")/x = 2]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[2]/string()', '2', '2'],
      ['(1, 2)[exists(doc("u:" || . || ".xml"))]', '1, 2', '1, 2'],
      ['(1, 2)[count(doc("u:" || . || ".xml")/x)]', '1', '1'],
      ['(doc("u:" || "a.xml")/a/n)[last()]/string()', '2', '2'],
      // A dynamic call may wait, but gives its value at once here.
      ['for $f in abs#1 return (1, 3, 5)[$f(-.) = 3]', '3', '3'],
    ]);
  });

  it('evaluates a predicate that is not async', async () => {
    await expectResourceOutcomes([
      ['(doc("u:" || "a.xml")/a/n)[. = 2]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[position() < 2]/string()', '1', '1'],
    ]);
  });
});
