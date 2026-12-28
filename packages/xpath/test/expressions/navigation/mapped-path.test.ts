import { describe, expect, it } from 'vitest';
import { sequenceOf } from '@exemplarjs/xdm/internal';
import { XPathCompilerBase } from '@/api/xpath-compiler-base';
import { coreLibrary } from '@/functions/core/index';
import { defineFunction } from '@/functions/signatures';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r><x n="1"><y/></x><x n="2"/></r>');
const SETTING = { contextItem: TREE, variables: { step: 'x', nodes: [TREE] } };

describe('a path whose last step is not an axis step', () => {
  it('evaluates the step for each node, keeping atomic values as they come', () => {
    expectOutcomes(
      [
        ['/r/x/string(@n)', 'xs:string 1, xs:string 2'],
        ['/r/x/local-name()', 'xs:string x, xs:string x'],
        ['//x/count(y)', 'xs:integer 1, xs:integer 0'],
        ['/r/x/position()', 'xs:integer 1, xs:integer 2'],
        ['/r/x/last()', 'xs:integer 2, xs:integer 2'],
      ],
      SETTING
    );
  });

  it('gives a function item its step makes the focus it was made in', () => {
    expectOutcomes(
      [
        ['(/r/x/@n/string#0) ! .()', 'xs:string 1, xs:string 2'],
        ['(/r/x/position#0) ! .()', 'xs:integer 1, xs:integer 2'],
        ['(/r/x/(position#0, last#0)) ! .()', 'xs:integer 1, xs:integer 2, xs:integer 2, xs:integer 2'],
      ],
      SETTING
    );
  });

  it('puts the nodes of a step in document order without duplicates', () => {
    expectOutcomes(
      [
        ['/r/x/(for $a in . return $a)', 'element x #2, element x #4'],
        ['/r/x/(for $a in (y, .) return $a)', 'element x #2, element y #3, element x #4'],
        ['//y/(for $a in (.., .) return $a/..)', 'element r #1, element x #2'],
        ['/r/x/(1, 2)[. = 9]', ''],
        ['/r/x/$step', 'xs:string x, xs:string x'],
        ['/r/none/$step', ''],
        ['/r/x/$nodes', 'document #0'],
        ['/r/x/($step, 1)[. = 9]', 'error XPTY0004'],
      ],
      SETTING
    );
  });

  it('puts in order the nodes a loop in the step joins, each part of which is in order', () => {
    expectOutcomes(
      [
        ['/r/((x[2], x[1]) ! .//@n)', 'attribute n #0, attribute n #1'],
        ['/r/(for $i in (2, 1) return x[$i]//@n)', 'attribute n #0, attribute n #1'],
        ['/r/((., .) ! .//x[1])', 'element x #2'],
        ['count(/r/(for $i in (1, 2) return .//x[1]))', 'xs:integer 1'],
        ['(/r/((x[2], x[1]) ! .//@n))[1]', 'attribute n #0'],
        ['let $found := /r/x[2] ! (., ..) ! .//@n return /r/$found', 'attribute n #0, attribute n #1'],
      ],
      SETTING
    );
  });

  it('asks a step that gives one string or one integer for each node for it as a plain value', () => {
    expectOutcomes(
      [
        ['/r/x/string()', 'xs:string , xs:string '],
        ['/r/x/string(@n)', 'xs:string 1, xs:string 2'],
        ['distinct-values(/r/x/string(@n))', 'xs:string 1, xs:string 2'],
        ['sum(/r/x/count(y))', 'xs:integer 1'],
        ['sum(/r/x/string-length(@n))', 'xs:integer 2'],
        ['sum((/r/x, /r)/string-length())', 'xs:integer 0'],
        ['sum(/r/x/@n/string-length())', 'xs:integer 2'],
        ['/r/x/@n/local-name()', 'xs:string n, xs:string n'],
        ['distinct-values(/r/x/string(position()))', 'xs:string 1, xs:string 2'],
        ['sum(/r/x/position())', 'xs:integer 3'],
        ['sum(/r/x/last())', 'xs:integer 4'],
        ['sum(/r/x/$big)', 'xs:integer 18014398509481986'],
        ['$step/string()', 'error XPTY0019'],
      ],
      { ...SETTING, variables: { ...SETTING.variables, big: 9_007_199_254_740_993n }, types: { big: 'xs:integer' } }
    );
  });

  it('counts the nodes of a step that gives them in order from several nodes', () => {
    expectOutcomes(
      [
        ['count($pair//x[1])', 'xs:integer 2'],
        ['count($pair/r/x[1])', 'xs:integer 2'],
        ['count($nodes//x[1])', 'xs:integer 1'],
      ],
      { ...SETTING, variables: { ...SETTING.variables, pair: [TREE, parse('<r><x/><x/></r>')] } }
    );
  });

  it("evaluates the nodes before an ordered step once where the path is counted (exemplar's choice)", () => {
    let calls = 0;
    // Counts its calls, giving two trees each time.
    const trees = defineFunction('fn:trees() as node()*', () => {
      calls++;
      return sequenceOf([TREE, parse('<r><x/></r>')]);
    });
    const compiled = new XPathCompilerBase({}, coreLibrary().add(trees)).compile('count(trees()//x[1])');
    expect([compiled.evaluateNumber(), calls]).toEqual([2, 1]);
  });

  it('goes on to further steps', () => {
    expectOutcomes(
      [
        ['/r/x/(for $a in . return $a)/@n', 'attribute n #0, attribute n #1'],
        ['/r/x/(for $a in . return $a)/string(@n)', 'xs:string 1, xs:string 2'],
      ],
      SETTING
    );
  });

  it('raises XPTY0018 for a step that gives both nodes and other items, and XPTY0019 for one applied to no node', () => {
    expectOutcomes(
      [
        ['/r/x/(for $a in (., 1) return $a)', 'error XPTY0018'],
        ['/r/x/string()/string()', 'error XPTY0019'],
        ['/r/none/(for $a in . return $a)', ''],
      ],
      SETTING
    );
  });

  it('awaits its nodes, and its step for each node', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")/a/n/doc("u:" || . || ".xml")/x/string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")/a/n/doc("u:" || . || ".xml")/string(x)', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")/a/n/(doc("u:" || . || ".xml")/x, 1)', 'error XPTY0018', 'error XPTY0018'],
      ['doc("u:" || "a.xml")/a/n/string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")/a/n/count(doc("u:" || . || ".xml")/x)', '1, 1', '1, 1'],
      ['doc("u:" || "a.xml")/a/n/exists(doc("u:" || . || ".xml"))', 'true, true', 'true, true'],
      ['doc("u:" || "a.xml")//none/doc("u:" || . || ".xml")', '', ''],
    ]);
  });
});
