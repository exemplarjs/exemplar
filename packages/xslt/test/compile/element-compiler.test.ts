import { describe, expect, it } from 'vitest';
import { SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { ElementCompiler } from '@/compile/element-compiler';
import { Frame, SYNCHRONOUS_CODE } from '@/compile/frame';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { codeOf, elementA, parse } from '../helpers/transform.ts';

/** A compiler of the element `a`, written with some attributes. */
function createElementCompiler(attributes = ''): ElementCompiler {
  const element = elementA(parse(`<r><a ${attributes}/></r>`));
  return new ElementCompiler(element, new StylesheetCompiler(), new Frame(SYNCHRONOUS, SYNCHRONOUS_CODE));
}

describe('the attributes an element compiler reads', () => {
  it('raise XTSE0010 where a required expression or value template is missing', () => {
    expect(codeOf(() => createElementCompiler().compileRequiredExpression())).toBe('XTSE0010');
    expect(codeOf(() => createElementCompiler().compileRequiredValueTemplate('name'))).toBe('XTSE0010');
  });

  it('are undefined where an optional one is missing', () => {
    expect(createElementCompiler().compileExpression()).toBeUndefined();
    expect(createElementCompiler().compileValueTemplate('name')).toBeUndefined();
  });

  it('compile a constant value template to its text', () => {
    expect(createElementCompiler('name="b"').compileRequiredValueTemplate('name').constantText).toBe('b');
  });
});
