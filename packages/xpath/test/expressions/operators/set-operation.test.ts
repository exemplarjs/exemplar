import { describe, expect, it } from 'vitest';
import { NodeSequence } from '@exemplarjs/xdm/internal';
import { XPathCompiler } from '@/index';
import { parse } from '../../helpers/evaluate.ts';
import { doubles, expectOutcomes } from '../../helpers/outcomes.ts';

const SETTING = { variables: { numbers: doubles(5, 6), text: 'b', nothing: [] } };

describe('a set operation', () => {
  it('gives nodes in document order without duplicates', () => {
    expectOutcomes(
      [
        ['//book | //price', 'element book #2, element price #5, element book #7, element price #10'],
        ['//price | //book', 'element book #2, element price #5, element book #7, element price #10'],
        ['//book union //book', 'element book #2, element book #7'],
        ['//book[1] | //book[2] | //book[1]', 'element book #2, element book #7'],
        ['//book intersect //book[2]', 'element book #7'],
        ['//book intersect //price', ''],
        ['//book except //book[1]', 'element book #7'],
        ['//book except //none', 'element book #2, element book #7'],
        ['//none except //book', ''],
        ['//none intersect //book', ''],
        ['//none | //absent', ''],
        ['//none | //book[1]', 'element book #2'],
        ['//book[1] | //none', 'element book #2'],
        ['//book[1] intersect //none', ''],
        ['//none | //book', 'element book #2, element book #7'],
        ['//book | //none', 'element book #2, element book #7'],
        ['(//book[2], //book[1]) except //price', 'element book #2, element book #7'],
        ['count(//* except //book)', 'xs:integer 5'],
        ['//book/(* except price)', 'element dc:title #3, element dc:title #8'],
        ['//book/(@id | price)', 'attribute id #0, element price #5, attribute id #2, element price #10'],
      ],
      SETTING
    );
  });

  it('gives the children of several names in document order', () => {
    const titlesAndPrices = 'element dc:title #3, element price #5, element dc:title #8, element price #10';
    expectOutcomes(
      [
        ['//book/(price | *:title | none)', titlesAndPrices],
        ['//(price | *:title)', titlesAndPrices],
        ['//book/(price | *:title)[1]', 'element dc:title #3, element dc:title #8'],
        ['//book/(none | absent)', ''],
      ],
      SETTING
    );
  });

  it('combine nodes of one tree by their indexes', () => {
    const doc = parse('<r><a/><b/><c/></r>');
    const evaluated = (expression: string) => new XPathCompiler().compile(expression).evaluate(doc);
    expect(evaluated('//a | //c | //b')).toBeInstanceOf(NodeSequence);
    expect(evaluated('//* except //b')).toBeInstanceOf(NodeSequence);
    expect(evaluated('//* intersect (//c, //a)')).toBeInstanceOf(NodeSequence);
    expect(evaluated('//* except ()')).toBeInstanceOf(NodeSequence);
    expect(evaluated('() | //*')).toBeInstanceOf(NodeSequence);
  });

  it('combine nodes of several trees as nodes', () => {
    expectOutcomes(
      [
        ["count(parse-xml('<x/>')/* | //book)", 'xs:integer 3'],
        ["(parse-xml('<x/>')/*, //book[1]) intersect //book", 'element book #2'],
        ["(//book[2], parse-xml('<x/>')/*) except //book", 'element x #1'],
        ['//book/@id except ()', 'attribute id #0, attribute id #2'],
        ['() intersect //book/@id', ''],
      ],
      SETTING
    );
  });

  it('raises XPTY0004 for an operand that is not nodes', () => {
    expectOutcomes(
      [
        ['1 | //book', 'error XPTY0004'],
        ['//book intersect 1', 'error XPTY0004'],
        ['(//book, 1) except //book', 'error XPTY0004'],
        ['1 | //none', 'error XPTY0004'],
        ['//none | 1', 'error XPTY0004'],
      ],
      SETTING
    );
  });
});
