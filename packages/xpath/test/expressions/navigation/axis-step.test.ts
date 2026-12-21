import { describe, expect, it } from 'vitest';
import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import { DynamicContext, type Environment } from '@/runtime/dynamic-context';
import { built } from '../../helpers/build.ts';
import { parse } from '../../helpers/evaluate.ts';
import { expectOutcomes, expectResourceOutcomes, outcomeOf } from '../../helpers/outcomes.ts';

const TREE = parse('<r a="1" b="2"><x n="1"><y/><y k="1"/></x><x n="2"/>text<x n="3"><y/></x><!--c--></r>');
const FROM_R = { contextItem: TREE.children()[0] ?? null };
const FROM_LAST_X = { contextItem: TREE.children()[0]?.children().at(-2) ?? null };

describe('an axis step', () => {
  it('selects the nodes on each axis in document order', () => {
    expectOutcomes(
      [
        ['child::x', 'element x #2, element x #5, element x #7'],
        ['*', 'element x #2, element x #5, element x #7'],
        ['node()', 'element x #2, element x #5, text #6, element x #7, comment #9'],
        ['text()', 'text #6'],
        ['comment()', 'comment #9'],
        ['descendant::y', 'element y #3, element y #4, element y #8'],
        [
          'descendant-or-self::*',
          'element r #1, element x #2, element y #3, element y #4, element x #5, element x #7, element y #8',
        ],
        ['self::r', 'element r #1'],
        ['self::x', ''],
        ['attribute::*', 'attribute a #0, attribute b #1'],
        ['@a', 'attribute a #0'],
        ['@b', 'attribute b #1'],
        ['@none', ''],
        ['parent::node()', 'document #0'],
        ['ancestor::*', ''],
        ['ancestor-or-self::node()', 'document #0, element r #1'],
        ['following::*', ''],
        ['namespace::*', 'namespace xml #1'],
        ['namespace::*:xml', 'namespace xml #1'],
        ['namespace::*:none', ''],
        ['child::none', ''],
      ],
      FROM_R
    );
    expectOutcomes(
      [
        ['preceding-sibling::*', 'element x #2, element x #5'],
        ['preceding::*', 'element x #2, element y #3, element y #4, element x #5'],
        ['ancestor::*', 'element r #1'],
        ['following-sibling::node()', 'comment #9'],
        ['parent::*', 'element r #1'],
        ['..', 'element r #1'],
      ],
      FROM_LAST_X
    );
  });

  it('asks its conditions of each node as the axis reaches it', () => {
    expectOutcomes(
      [
        ['x[@n]', 'element x #2, element x #5, element x #7'],
        ['x[y]', 'element x #2, element x #7'],
        ['x[y[@k]]', 'element x #2'],
        ['x[@n = 2]', 'element x #5'],
        ['x[y][@n = 3]', 'element x #7'],
        ['*[self::x]', 'element x #2, element x #5, element x #7'],
        ['x[@none]', ''],
        ['*:x[@n]', 'element x #2, element x #5, element x #7'],
        ['Q{}*[@n = 2]', 'element x #5'],
        ['Q{urn:none}*', ''],
        ['xs:*', ''],
      ],
      FROM_R
    );
    expectOutcomes(
      [
        ['namespace::*[. = "http://www.w3.org/XML/1998/namespace"]', 'namespace xml #1'],
        ['namespace::*[. = "none"]', ''],
      ],
      FROM_R
    );
  });

  it('counts its nodes, and gives the string of its first, an attribute by name read from the tree', () => {
    expectOutcomes(
      [
        ['count(x)', 'xs:integer 3'],
        ['count(@*)', 'xs:integer 2'],
        ['count(x[y])', 'xs:integer 2'],
        ['string-length(@a)', 'xs:integer 1'],
        ['string-length(@none)', 'xs:integer 0'],
        ['string-length(attribute::element(a))', 'xs:integer 0'],
        ['string-length(x[1])', 'xs:integer 0'],
        ['string-length(x[9])', 'xs:integer 0'],
        ['string-length(..)', 'xs:integer 4'],
        ['x/string-length(@n)', 'xs:integer 1, xs:integer 1, xs:integer 1'],
        ['@a = "1"', 'xs:boolean true'],
        ['@*[2] = "2"', 'xs:boolean true'],
        ['x[@*:n]', 'element x #2, element x #5, element x #7'],
        ['x[@*]', 'element x #2, element x #5, element x #7'],
        ['x/y[@*]', 'element y #4'],
        ['x[@n[. = "2"]]', 'element x #5'],
        ['sum(x/string-length(@none))', 'xs:integer 0'],
        ['sum(x/string-length(@n))', 'xs:integer 3'],
      ],
      FROM_R
    );
    const anyAttribute = built('@*');
    const r = TREE.children()[0] as XdmNode;
    expect(anyAttribute.evaluateAsString(new DynamicContext(r, 1, 1, [], {} as Environment))).toBe('1');
    expectOutcomes(
      [
        ['string-length(@a)', 'error XPDY0002'],
        ['count(x)', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });

  it('clears its cached conditions before giving the string of a node', () => {
    expectOutcomes(
      [
        ['//x/string-length(@n[. = count($codes) + 1])', 'xs:integer 0, xs:integer 0, xs:integer 1'],
        ['//x/concat(@n[. != count($codes)], "-")', 'xs:string 1-, xs:string -, xs:string 3-'],
      ],
      { contextItem: TREE, variables: { codes: ['a', 'b'] } }
    );
  });

  it('stops at a literal position, counted along the axis', () => {
    expectOutcomes(
      [
        ['x[1]', 'element x #2'],
        ['x[2]', 'element x #5'],
        ['x[9]', ''],
        ['x[0]', ''],
        ['x[y][2]', 'element x #7'],
        ['x[@n][1]', 'element x #2'],
        ['@*[1]', 'attribute a #0'],
        ['@*[2]', 'attribute b #1'],
        ['@*[5]', ''],
        ['x[1][@n = 1]', 'element x #2'],
      ],
      FROM_R
    );
    expectOutcomes(
      [
        ['preceding-sibling::*[1]', 'element x #5'],
        ['preceding-sibling::x[2]', 'element x #2'],
        ['ancestor::*[1]', 'element r #1'],
        ['preceding-sibling::*[0]', ''],
      ],
      FROM_LAST_X
    );
  });

  it('tests no condition before a position that selects nothing', () => {
    expectOutcomes(
      [
        ['x[@n = 1 or error()][0]', ''],
        ['@*[. = 3 or error()][0]', ''],
        ['exists(//y[@k = 2 or error()][0])', 'xs:boolean false'],
      ],
      FROM_R
    );
  });

  it('filters by the predicates after a position, and by any that read a position', () => {
    expectOutcomes(
      [
        ['x[last()]', 'element x #7'],
        ['x[position() > 1]', 'element x #5, element x #7'],
        ['x[position() = last()]', 'element x #7'],
        ['x[1][last()]', 'element x #2'],
        ['x[last()][1]', 'element x #7'],
        ['x[@n][last()][@n = 3]', 'element x #7'],
      ],
      FROM_R
    );
    expectOutcomes(
      [
        ['preceding-sibling::*[last()]', 'element x #2'],
        ['preceding-sibling::*[position() < 3]', 'element x #2, element x #5'],
      ],
      FROM_LAST_X
    );
  });

  it('tells whether it selects any node, and counts and streams them', () => {
    expectOutcomes(
      [
        ['boolean(x)', 'xs:boolean true'],
        ['boolean(none)', 'xs:boolean false'],
        ['not(@a)', 'xs:boolean false'],
        ['boolean(x[2])', 'xs:boolean true'],
        ['boolean(x[9])', 'xs:boolean false'],
        ['boolean(x[0])', 'xs:boolean false'],
        ['boolean(x[last()])', 'xs:boolean true'],
        ['boolean(@*[2])', 'xs:boolean true'],
        ['boolean(@*[9])', 'xs:boolean false'],
        ['boolean(x[@n = 3])', 'xs:boolean true'],
        ['count(x[1])', 'xs:integer 1'],
        ['exists(x)', 'xs:boolean true'],
        ['exists(x[y])', 'xs:boolean true'],
        ['exists(parent::*)', 'xs:boolean false'],
        ['head(x[y])', 'element x #2'],
        ['exists(@a)', 'xs:boolean true'],
        ['head(*:x)', 'element x #2'],
        ['count(*:x)', 'xs:integer 3'],
      ],
      FROM_R
    );
  });

  it('lists the nodes of an axis from an attribute or a namespace node, which has no node index', () => {
    expectOutcomes(
      [
        ['x[1]/@n/..', 'element x #2'],
        ['x[1]/@n/ancestor::*', 'element r #1, element x #2'],
        ['x[1]/@n/..[0]', ''],
        ['x/@n[..]/string()', 'xs:string 1, xs:string 2, xs:string 3'],
        ['x/@n[string(..) = ""]/string()', 'xs:string 1, xs:string 2, xs:string 3'],
        ['x/@n[.]/string()', 'xs:string 1, xs:string 2, xs:string 3'],
        ['("a", "")[boolean(.)]', 'xs:string a'],
        ['namespace::*/..', 'element r #1'],
        ['x[1]/@n/ancestor::*[position() = last()]', 'element r #1'],
        ['x[1]/@n ! count(ancestor::*)', 'xs:integer 2'],
      ],
      FROM_R
    );
  });

  it('raises the errors of a step with no node to start from', () => {
    expect(outcomeOf('child::x', { contextItem: null })).toBe('error XPDY0002');
    expectOutcomes(
      [
        ['(1, 2)[child::x]', 'error XPTY0020'],
        ['boolean(child::x)', 'error XPDY0002'],
      ],
      { contextItem: null }
    );
  });

  it('awaits a condition or a predicate that reads a resource, asked of each node in turn', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")/a/n[exists(doc("u:" || . || ".xml"))]/string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")/a/n[doc("u:" || . || ".xml")/x = 2][1]/string()', '2', '2'],
      ['doc("u:" || "a.xml")/a/n[1][exists(doc("u:" || . || ".xml"))]/string()', '1', '1'],
      ['doc("u:" || "a.xml")/a/n[position() = doc("u:" || "2.xml")/x]/string()', '2', '2'],
      ['doc("u:" || "a.xml")//n[2]/preceding-sibling::n[exists(doc("u:" || . || ".xml"))]/string()', '1', '1'],
      ['doc("u:" || "a.xml")/a/n/@none[exists(doc("u:" || "b.xml"))]', '', ''],
      ['doc("u:" || "a.xml")/a/*:n[exists(doc("u:" || . || ".xml"))]/string()', '1, 2', '1, 2'],
      ['doc("u:" || "a.xml")/a/n[exists(doc("u:" || . || ".xml"))][9]', '', ''],
      ['doc("u:" || "a.xml")/a/n[0][exists(doc("u:" || . || ".xml"))]', '', ''],
      ['doc("u:" || "a.xml")//n[2]/ancestor-or-self::*[exists(doc("u:" || "b.xml"))][last()]/local-name()', 'a', 'a'],
      [
        'doc("u:" || "a.xml")/a/n[doc("u:" || . || ".xml")/x = 2]/..[exists(doc("u:" || "b.xml"))]/local-name()',
        'a',
        'a',
      ],
    ]);
  });

  it('evaluates a part of a condition that is the same for every node again for each stream of the step', () => {
    const outcomes: [string, string][] = [
      ['for $n in ("1", "3") return string(head(//x[@n = concat($n, "")])/@n)', 'xs:string 1, xs:string 3'],
      [
        'for $n in ("1", "3") return (//x[@n = concat($n, "")], "z")',
        'element x #2, xs:string z, element x #7, xs:string z',
      ],
      ['some $n in ("9", "3") satisfies //x[@n = concat($n, "")]/y', 'xs:boolean true'],
      ['every $n in ("1", "2") satisfies //x[@n = concat($n, "")]/y', 'xs:boolean false'],
      [
        '//x/(let $n := string(@n) return //x[@n = concat($n, "")])/string(@n)',
        'xs:string 1, xs:string 2, xs:string 3',
      ],
      [
        'for $n in ("1", "3") return if (exists(//x[@n = concat($n, "")])) then count(//x[@n = concat($n, "")]/y) else ()',
        'xs:integer 2, xs:integer 1',
      ],
    ];
    expectOutcomes(outcomes, { contextItem: TREE });
  });

  it('knows the kind of its nodes from its test, or from its axis for attributes and namespaces', () => {
    const kindOf = (text: string): NodeKind | undefined => built(text).type.nodeKind;
    expect(['x', '*', 'self::x', 'ancestor::*', 'element()'].map((text) => kindOf(text))).toEqual(
      Array.from({ length: 5 }, () => NodeKind.ELEMENT)
    );
    expect([kindOf('@n'), kindOf('@*'), kindOf('attribute::node()')]).toEqual(
      Array.from({ length: 3 }, () => NodeKind.ATTRIBUTE)
    );
    expect([kindOf('text()'), kindOf('comment()'), kindOf('namespace::node()')]).toEqual([
      NodeKind.TEXT,
      NodeKind.COMMENT,
      NodeKind.NAMESPACE,
    ]);
    expect([kindOf('node()'), kindOf('..'), kindOf('self::node()')]).toEqual([undefined, undefined, undefined]);
    expect([kindOf('x/@n'), kindOf('x/y/text()'), kindOf('x//node()'), kindOf('x[y/@k]')]).toEqual([
      NodeKind.ATTRIBUTE,
      NodeKind.TEXT,
      undefined,
      NodeKind.ELEMENT,
    ]);
  });

  it('lists the nodes of an axis that is not walked by node index', async () => {
    await expectResourceOutcomes([
      ['doc("u:" || "a.xml")/a ! n[exists(doc("u:" || . || ".xml"))]/string()', '1, 2', '1, 2'],
      ['count(doc("u:" || "a.xml")/a ! n[exists(doc("u:" || . || ".xml"))])', '2', '2'],
      [
        'doc("u:" || "a.xml")/a/namespace::*[exists(doc("u:" || "b.xml"))]/string()',
        'http://www.w3.org/XML/1998/namespace',
        'http://www.w3.org/XML/1998/namespace',
      ],
      ['doc("u:" || "a.xml")/a/namespace::*:xml[exists(doc("u:" || "b.xml"))]/local-name()', 'xml', 'xml'],
      ['doc("u:" || "a.xml")/a/namespace::*:none[exists(doc("u:" || "b.xml"))]', '', ''],
      [
        'doc("u:" || "a.xml")/self::document-node(element(a))[exists(doc("u:" || "b.xml"))]/a/n/string()',
        '1, 2',
        '1, 2',
      ],
      ['doc("u:" || "a.xml")/self::document-node(element(n))[exists(doc("u:" || "b.xml"))]', '', ''],
      [
        'doc("u:" || "c.xml")//@k/self::attribute(k, xs:untypedAtomic)[exists(doc("u:" || "b.xml"))]/string()',
        '1, 2',
        '1, 2',
      ],
    ]);
  });
});
