import { describe, expect, it } from 'vitest';
import type { XdmNode } from '@exemplarjs/xdm';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, expectResourceOutcomes } from '../../helpers/outcomes.ts';

const TREE = parse('<r a="1"><x n="1" m="5"><y/><y k="1"><z/></y></x><x n="2"/><x n="3"><y><z/></y></x></r>');
const OTHER = parse('<r><x n="9"><y/></x></r>');
const SETTING = { contextItem: TREE, variables: { other: OTHER, mixed: [TREE, OTHER] } };

describe('a path of axis steps', () => {
  it('runs its steps on the numbers of one tree', () => {
    expectOutcomes(
      [
        ['/r/x', 'element x #2, element x #6, element x #7'],
        ['/r/x/y', 'element y #3, element y #4, element y #8'],
        ['//y', 'element y #3, element y #4, element y #8'],
        ['//y/z', 'element z #5, element z #9'],
        ['//z/..', 'element y #4, element y #8'],
        ['//z/ancestor::*', 'element r #1, element x #2, element y #4, element x #7, element y #8'],
        ['/r/x/@n', 'attribute n #1, attribute n #4, attribute n #5'],
        ['//@*', 'attribute a #0, attribute n #1, attribute m #2, attribute k #3, attribute n #4, attribute n #5'],
        ['//x/@*', 'attribute n #1, attribute m #2, attribute n #4, attribute n #5'],
        ['/r/x[y]/@n', 'attribute n #1, attribute n #5'],
        ['/r/x[2]/@n', 'attribute n #4'],
        ['//y[1]', 'element y #3, element y #8'],
        ['//x/y[2]', 'element y #4'],
        ['//y[z]/..', 'element x #2, element x #7'],
        ['/r/x/y/z/parent::y/parent::x', 'element x #2, element x #7'],
        ['//x[@n > 1]/@n', 'attribute n #4, attribute n #5'],
        ['/r/none/y', ''],
        ['/r/x/@none', ''],
        ['//z/ancestor-or-self::*/@n', 'attribute n #1, attribute n #5'],
        ['/r/x[0]/y', ''],
        ['//*:y/*:z', 'element z #5, element z #9'],
        ['/r/x/@*[1]', 'attribute n #1, attribute n #4, attribute n #5'],
      ],
      SETTING
    );
  });

  it('starts from the number of a focus node when its first step is a step', () => {
    expectOutcomes(
      [
        ['/r ! reverse(x/@n)/string()', 'xs:string 3, xs:string 2, xs:string 1'],
        ['/r ! reverse(x/y)', 'element y #8, element y #4, element y #3'],
        ['/r ! string(x[1]/@m)', 'xs:string 5'],
        ['/r ! string(x[9]/@m)', 'xs:string '],
        ['/r ! boolean(x/y/z)', 'xs:boolean true'],
        ['/r ! boolean(x/none)', 'xs:boolean false'],
        ['/r ! boolean(x[1]/y)', 'xs:boolean true'],
        ['/r ! boolean(x[2]/y)', 'xs:boolean false'],
        ['string((/r/x)[1]/@n[position() = 1])', 'xs:string 1'],
      ],
      SETTING
    );
  });

  it('runs child steps and a last attribute step from a focus held by index as a chain, read as far as asked', () => {
    const r = TREE.children()[0] as XdmNode;
    const focus = new DynamicContext(r, 1, 1, [], {} as Environment);
    expect(built('x/y/@k').evaluateAsString(focus)).toBe('1');
    expect(built('x/y/@none').evaluateAsString(focus)).toBeUndefined();
    expect(built('x/y').count(focus)).toBe(3);
    const document = new DynamicContext(TREE, 1, 1, [], {} as Environment);
    expect(built('/r/x/y/@k').evaluateAsString(document)).toBe('1');
    expectOutcomes(
      [
        ['/r ! x/y/@k', 'attribute k #3'],
        ['/r ! count(x/y/@*)', 'xs:integer 1'],
        ['/r ! count(x/y/attribute::node())', 'xs:integer 1'],
        ['/r ! x/y/z', 'element z #5, element z #9'],
        ['/r ! boolean(x/y/@k)', 'xs:boolean true'],
        ['/r ! x[@n = 3]/y/z', 'element z #9'],
      ],
      SETTING
    );
  });

  it('compares child names by expanded name in a chain where prefixes share one', () => {
    const shared = parse('<r xmlns:a="urn:u" xmlns:b="urn:u"><a:x/><b:x/><x/></r>');
    expectOutcomes([['/r/p:x', 'element a:x #2, element b:x #3']], {
      contextItem: shared,
      options: { namespaces: { p: 'urn:u' } },
    });
  });

  it('keeps // apart from a step after it on an axis other than child or attribute', () => {
    expectOutcomes(
      [
        ['.//self::x/@n/string()', 'xs:string 1, xs:string 2, xs:string 3'],
        ['//self::y/count(*)', 'xs:integer 0, xs:integer 1, xs:integer 1'],
        ['x//parent::x/@n/string()', ''],
      ],
      SETTING
    );
  });

  it('applies each step node by node when the nodes are not of one tree', () => {
    expectOutcomes(
      [
        ['$mixed/r/x', 'element x #2, element x #6, element x #7, element x #2'],
        ['$mixed//y', 'element y #3, element y #4, element y #8, element y #3'],
        ['$mixed/r/x/@n', 'attribute n #1, attribute n #4, attribute n #5, attribute n #0'],
        ['($other, /)/r/x/y', 'element y #3, element y #4, element y #8, element y #3'],
        ['/r/@a/..', 'element r #1'],
        ['/r/x/@n/..', 'element x #2, element x #6, element x #7'],
        ['/r/@a/../x', 'element x #2, element x #6, element x #7'],
        ['//@n/../y', 'element y #3, element y #4, element y #8'],
      ],
      SETTING
    );
  });

  it('applies a step that cannot run on numbers node by node', () => {
    expectOutcomes(
      [
        ['/r/x[last()]/y', 'element y #8'],
        ['/r/x[position() > 1]/@n', 'attribute n #4, attribute n #5'],
        ['//x/namespace::*', 'namespace xml #2, namespace xml #6, namespace xml #7'],
        ['/r/x/y[last()]/z', 'element z #5, element z #9'],
        ['/r/x[1][@n]/y', 'element y #3, element y #4'],
        ['/r/x/@*[last()]', 'attribute m #2, attribute n #4, attribute n #5'],
      ],
      SETTING
    );
  });

  it('counts its nodes and finds whether it has any without making them all', () => {
    expectOutcomes(
      [
        ['count(//y)', 'xs:integer 3'],
        ['count(/r/x/@*)', 'xs:integer 4'],
        ['count($mixed//y)', 'xs:integer 4'],
        ['exists(//z)', 'xs:boolean true'],
        ['exists(//none)', 'xs:boolean false'],
        ['boolean(//x/@m)', 'xs:boolean true'],
        ['boolean(/r/x/none)', 'xs:boolean false'],
        ['boolean($mixed/r/x)', 'xs:boolean true'],
        ['not($mixed/r/none)', 'xs:boolean true'],
        ['head(/r/x)', 'element x #2'],
        ['head(//y/z)', 'element z #5'],
        ['boolean(/r/none/y)', 'xs:boolean false'],
        ['boolean(/r/x[last()]/y)', 'xs:boolean true'],
        ['let $elements := //* return boolean($elements/@k)', 'xs:boolean true'],
        ['let $elements := //* return boolean($elements/@none)', 'xs:boolean false'],
        ['count(/r/x[last()]/y)', 'xs:integer 1'],
      ],
      SETTING
    );
  });

  it('reads the attributes that pass a condition, and stops at a step that finds nothing', () => {
    expectOutcomes(
      [
        ['/r/x/@n[. = "1"]', 'attribute n #1'],
        ['/r/x/@*[. = 5]', 'attribute m #2'],
        ['/r/none/@*[1]', ''],
        ['/r/none/y/@*[1]', ''],
        ['/r/x/none/y', ''],
      ],
      SETTING
    );
  });

  it('gives the string of its first node, read from one node through one step where it can be', () => {
    expectOutcomes(
      [
        ['for $x in /r/x return string($x/@n)', 'xs:string 1, xs:string 2, xs:string 3'],
        ['for $x in /r/x return string($x/..)', 'xs:string , xs:string , xs:string '],
        ['for $x in /r/x return string($x/../@a)', 'xs:string 1, xs:string 1, xs:string 1'],
        ['for $x in /r/x return string($x/y[1])', 'xs:string , xs:string , xs:string '],
        ['for $x in /r/x return string($x/y[1]/..)', 'xs:string , xs:string , xs:string '],
        ['for $x in /r/x return $x/@n = "2"', 'xs:boolean false, xs:boolean true, xs:boolean false'],
        ['for $x in (1, 2) return string($x/..)', 'error XPTY0019'],
      ],
      SETTING
    );
  });

  it('raises XPTY0019 for a step applied to an item that is no node', () => {
    expectOutcomes(
      [
        ['(1, 2)/x', 'error XPTY0019'],
        ['$mixed/string()/x', 'error XPTY0019'],
        ['boolean((1, 2)/x)', 'error XPTY0019'],
      ],
      SETTING
    );
  });

  it('awaits its first step, and a step that reads a resource, node by node', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")/a/n/string()', '1, 2', '1, 2'],
      ['count(doc("u:" || "a.xml")/a/n)', '2', '2'],
      ['doc("u:" || "a.xml")/a/n[exists(doc("u:" || . || ".xml"))]/../n[1]/string()', '1', '1'],
      ['count(doc("u:" || "a.xml")/a/n/doc("u:" || . || ".xml")/x)', '2', '2'],
      ['doc("u:" || "a.xml")//none/n', '', ''],
      ['doc("u:" || "a.xml")/a/n/text()[exists(doc("u:" || "b.xml"))]/string()', '1, 2', '1, 2'],
      ['(doc("u:" || "b.xml")/b/string())/x', 'error XPTY0019', 'error XPTY0019'],
    ]);
  });
});
