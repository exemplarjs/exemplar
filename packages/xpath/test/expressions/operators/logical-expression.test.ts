import { describe, expect, it, vi } from 'vitest';
import { LogicalExpression } from '@/expressions/operators/logical-expression';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes, expectResourceOutcomes, TRUE_BY_FIRST_NODE } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a and b', () => {
  it('is true when both operands are, the right asked only when the left is true', () => {
    expectOutcomes(
      [
        ['1 and 1', 'xs:boolean true'],
        ['1 and 0', 'xs:boolean false'],
        ['0 and 1', 'xs:boolean false'],
        ['() and error()', 'xs:boolean false'],
        ['//book and //price', 'xs:boolean true'],
        ['//book and //none', 'xs:boolean false'],
        ['//book[@year and price]', 'element book #2'],
        ['//book[@id and @none]', ''],
        ['//book[@none and error()]', ''],
        ['(1 and 1, 0 and 0)', 'xs:boolean true, xs:boolean false'],
        ['1 and error()', 'error FOER0000'],
        ['(1, 2) and 1', 'error FORG0006'],
      ],
      SETTING
    );
  });

  it('awaits each operand it asks', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")//n = 1 and doc("u:" || "b.xml")/b = 3', 'true', 'true'],
      ['doc("u:" || "a.xml")//n = 9 and error()', 'false', 'false'],
      ['1 and doc("u:" || "a.xml")//n = 1', 'true', 'true'],
      ['doc("u:" || "a.xml")//n = 1 and doc("u:" || "b.xml")/b = 9', 'false', 'false'],
      ['0 and doc("u:" || "a.xml")//n = 1', 'false', 'false'],
      ['(if (0) then doc("u:" || "a.xml") else 1) and 0', 'false', 'false'],
    ]);
  });
});

describe('a or b', () => {
  it('is true when either operand is, the right asked only when the left is false', () => {
    expectOutcomes(
      [
        ['1 or 1', 'xs:boolean true'],
        ['0 or 1', 'xs:boolean true'],
        ['0 or 0', 'xs:boolean false'],
        ['1 or error()', 'xs:boolean true'],
        ['//none or //price', 'xs:boolean true'],
        ['//none or //nothing', 'xs:boolean false'],
        ['//book[@year or @none]', 'element book #2'],
        ['//book[@none or @nothing]', ''],
        ['//book[@id or error()]', 'element book #2, element book #7'],
        ['0 or error()', 'error FOER0000'],
        ['(1, 2) or 1', 'error FORG0006'],
      ],
      SETTING
    );
  });

  it('awaits each operand it asks', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")//n = 1 or error()', 'true', 'true'],
      ['doc("u:" || "a.xml")//n = 9 or doc("u:" || "b.xml")/b = 3', 'true', 'true'],
      ['0 or doc("u:" || "a.xml")//n = 1', 'true', 'true'],
      ['doc("u:" || "a.xml")//n = 9 or doc("u:" || "b.xml")/b = 9', 'false', 'false'],
      ['1 or doc("u:" || "a.xml")//n = 1', 'true', 'true'],
    ]);
  });
});

describe('a logical expression with one async operand', () => {
  it('asks the other for its truth alone, whichever comes first', async () => {
    await expectResourceOutcomes([
      [`${TRUE_BY_FIRST_NODE} and doc("u:" || "a.xml")`, 'true', 'true'],
      [`doc("u:" || "a.xml") and ${TRUE_BY_FIRST_NODE}`, 'true', 'true'],
      [`(if (0) then doc("u:" || "a.xml") else 1) and ${TRUE_BY_FIRST_NODE}`, 'true', 'true'],
      [`empty(doc("u:" || "a.xml")) or ${TRUE_BY_FIRST_NODE}`, 'true', 'true'],
    ]);
  });
});

describe('a logical expression with no async operand, in an async evaluation', () => {
  it('asks its operands only for their effective boolean values', async () => {
    const operands = [built('1 = 1'), built('2 = 2')] as const;
    const spies = operands.map((operand) => vi.spyOn(operand, 'evaluate'));
    const context = new DynamicContext(undefined, 0, 0, [], {} as Environment);
    const value = await new LogicalExpression('and', ...operands).evaluateAsync(context);
    expect(value.at(0)).toMatchObject({ value: true });
    for (const spy of spies) expect(spy).not.toHaveBeenCalled();
  });
});
