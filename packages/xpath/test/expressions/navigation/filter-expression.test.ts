import { describe, it } from 'vitest';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, expectOutcomesWaiting } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1"><y/></x><x n="2"/><x n="3"/></r>');
const SETTING = { contextItem: TREE, variables: { numbers: [5, 6, 7], one: 4 } };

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

  it('waits for its base, and for its predicate for each item', async () => {
    await expectOutcomesWaiting([
      ['(doc("u:" || "a.xml")/a/n)[. = doc("u:" || "2.xml")/x]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[2 = doc("u:" || . || ".xml")/x]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[doc("u:" || position() || ".xml")/x = 2]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[2]/string()', '2', '2'],
      ['(1, 2)[exists(doc("u:" || . || ".xml"))]', '1, 2', '1, 2'],
      ['(1, 2)[count(doc("u:" || . || ".xml")/x)]', '1', '1'],
      ['(doc("u:" || "a.xml")/a/n)[last()]/string()', '2', '2'],
    ]);
  });

  it('asks a predicate that does not wait as it is', async () => {
    await expectOutcomesWaiting([
      ['(doc("u:" || "a.xml")/a/n)[. = 2]/string()', '2', '2'],
      ['(doc("u:" || "a.xml")/a/n)[position() < 2]/string()', '1', '1'],
    ]);
  });
});
