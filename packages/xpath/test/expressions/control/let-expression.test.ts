import { describe, expect, it } from 'vitest';
import type { XdmValue } from '@exemplarjs/xdm';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { doubles, expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a let expression', () => {
  it('binds each value in turn, each in scope for those after it and for the body', () => {
    expectOutcomes(
      [
        ['let $a := 1 return $a', 'xs:integer 1'],
        ['let $a := (1, 2), $b := ($a, 3) return count($b)', 'xs:integer 3'],
        ['let $a := //book return $a/@id', 'attribute id #0, attribute id #2'],
        ['let $a := 1 return let $a := 2 return $a', 'xs:integer 2'],
        ['let $a := $numbers return ($a, $a)', 'xs:double 5, xs:double 6, xs:double 5, xs:double 6'],
        ['(let $a := 1 return $a, $a)', 'error XPST0008'],
      ],
      SETTING
    );
  });

  it('answers each form as its body does', () => {
    expectOutcomes(
      [
        ['count(let $a := //book return $a)', 'xs:integer 2'],
        ['exists(let $a := //book return $a/price)', 'xs:boolean true'],
        ['boolean(let $a := //none return $a)', 'xs:boolean false'],
        ['not(let $a := 1 return $a = 1)', 'xs:boolean false'],
        ['string-length(let $a := "abc" return $a)', 'xs:integer 3'],
        ['sum(//book/(let $a := 2 return $a))', 'xs:integer 4'],
        ['(let $a := //book return $a)[2]', 'element book #7'],
        ['let $a := //book return $a[1]', 'element book #2'],
        ['(let $a := 1 return ($a, error()))[1]', 'xs:integer 1'],
      ],
      SETTING
    );
  });

  it('writes its items as its body does', () => {
    const expression = built('let $a := (1, 2) return $a');
    const written: XdmValue[] = [];
    expression.writeTo(new DynamicContext(undefined, 0, 0, [], {} as Environment), {
      append: (value) => written.push(value),
    });
    expect(written.map((value) => value.length)).toEqual([2]);
  });

  it('pushes its items only when they are nodes of one kind other than attributes', () => {
    const pushesItems = ['b', '@b', '(1, 2)', '(b, @b)'].map((body) => built(`let $a := 1 return ${body}`).pushesItems);
    expect(pushesItems).toEqual([true, false, false, false]);
  });

  it('has the type of its body', () => {
    expect(built('let $a := 1 return "a"').type.atomicType?.toString()).toBe('xs:string');
    expect(built('let $a := . return 1').reads).toBe(built('.').reads);
  });

  it('awaits a value that reads a resource, then binds the rest', async () => {
    await expectResourceOutcomes([
      ['let $d := doc("u:" || "a.xml") return count($d//n)', '2', '2'],
      ['let $a := 1, $d := doc("u:" || "a.xml"), $b := 2 return ($a, $d/a/n[$b]/string())', '1, 2', '1, 2'],
      ['let $d := doc("u:" || "a.xml"), $e := doc("u:" || "b.xml") return $d//n[. = 3 - count($e)]/string()', '2', '2'],
      ['let $a := 1 return doc("u:" || "b.xml")/b/string()', '3', '3'],
      ['let $d := doc("u:" || "a.xml") return error()', 'error FOER0000', 'error FOER0000'],
    ]);
  });
});
