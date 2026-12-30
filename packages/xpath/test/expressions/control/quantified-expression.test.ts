import { describe, it } from 'vitest';
import { doubles, expectOutcomes, expectResourceOutcomes, TRUE_BY_FIRST_NODE } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a quantified expression', () => {
  it('is true when the condition holds for some, or for every, combination of the items', () => {
    expectOutcomes(
      [
        ['some $a in (1, 2) satisfies $a = 2', 'xs:boolean true'],
        ['some $a in (1, 2) satisfies $a = 3', 'xs:boolean false'],
        ['every $a in (1, 2) satisfies $a > 0', 'xs:boolean true'],
        ['every $a in (1, 2) satisfies $a > 1', 'xs:boolean false'],
        ['some $a in () satisfies 1', 'xs:boolean false'],
        ['every $a in () satisfies ()', 'xs:boolean true'],
        ['some $a in (1, 2), $b in (2, 3) satisfies $a = $b', 'xs:boolean true'],
        ['every $a in (1, 2), $b in (3, 4) satisfies $a < $b', 'xs:boolean true'],
        ['every $a in (1, 2), $b in (2, 3) satisfies $a < $b', 'xs:boolean false'],
        ['some $b in //book satisfies $b/@year', 'xs:boolean true'],
        ['every $b in //book satisfies $b/@year', 'xs:boolean false'],
        ['//book[some $p in price satisfies $p > 10]', 'element book #2'],
      ],
      SETTING
    );
  });

  it('reads no further than the combination that decides it', () => {
    expectOutcomes(
      [
        ['some $a in (1, error()) satisfies $a = 1', 'xs:boolean true'],
        ['every $a in (1, error()) satisfies $a = 2', 'xs:boolean false'],
        ['some $a in (1, 2) satisfies error()', 'error FOER0000'],
      ],
      SETTING
    );
  });

  it('awaits its bindings and its condition, and stops at the combination that decides it', async () => {
    await expectResourceOutcomes([
      ['some $n in doc("u:" || "a.xml")//n satisfies doc("u:" || $n || ".xml")/x = 2', 'true', 'true'],
      ['every $n in doc("u:" || "a.xml")//n satisfies doc("u:" || $n || ".xml")/x = 1', 'false', 'false'],
      ['some $n in doc("u:" || "a.xml")//n satisfies $n = 9', 'false', 'false'],
      ['every $n in doc("u:" || "a.xml")//n satisfies $n > 0', 'true', 'true'],
      ['some $n in (1, 9) satisfies doc("u:" || $n || ".xml")/x = 1', 'true', 'true'],
      ['some $n in (1, 2) satisfies ($n = 1 or exists(doc("u:" || $n || ".xml")))', 'true', 'true'],
      ['every $n in (9, 1) satisfies exists(doc("u:" || $n || ".xml"))', 'error FODC0002', 'error FODC0002'],
      [
        'some $n in (1, 2) satisfies doc("u:" || $n || ".xml")/x = string-length(string-join(("a", "b")))',
        'true',
        'true',
      ],
    ]);
  });

  it('asks a condition that cannot wait for its truth alone, where a binding is async', async () => {
    await expectResourceOutcomes([
      [`some $n in doc("u:" || "a.xml")//n satisfies ${TRUE_BY_FIRST_NODE}`, 'true', 'true'],
      [`every $n in doc("u:" || "a.xml")//n satisfies ${TRUE_BY_FIRST_NODE}`, 'true', 'true'],
    ]);
  });
});
