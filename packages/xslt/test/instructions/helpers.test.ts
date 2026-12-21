import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmNode } from '@exemplarjs/xdm';
import { ArraySequence, SingletonSequence } from '@exemplarjs/xdm/internal';
import { endElementAfter, singleNodeOf } from '@/instructions/helpers';
import type { Output } from '@/runtime/output/output';
import { codeOf, errorOf, lineOf, parse, rootTemplate, transform } from '../helpers/transform.ts';

/** An output that records which ends it was asked to write. */
function createRecordingOutput(): { out: Output; ended: string[] } {
  const ended: string[] = [];
  const out = { endElement: () => ended.push('element') } as unknown as Output;
  return { out, ended };
}

describe('ending an element after its content', () => {
  it('ends it synchronously when nothing is pending, and once the content has finished when it is async', async () => {
    const { out, ended } = createRecordingOutput();
    expect(endElementAfter(undefined, out)).toBeUndefined();
    expect(ended).toEqual(['element']);
    let finish = (): void => {};
    const pending = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const ending = endElementAfter(pending, out);
    expect(ended).toEqual(['element']);
    finish();
    await ending;
    expect(ended).toEqual(['element', 'element']);
  });
});

describe('the one node a value must hold', () => {
  const node = parse('<doc/>') as XdmNode;

  it('is that node, and the error given for an empty value, several items or an atomic value', () => {
    expect(singleNodeOf(new SingletonSequence(node), 'E', 'one node')).toBe(node);
    const values = [
      new ArraySequence([]),
      new ArraySequence([node, node]),
      new SingletonSequence(XdmAtomicValue.string('x')),
    ];
    expect(values.map((value) => codeOf(() => singleNodeOf(value, 'XTTE1000', 'one node')))).toEqual([
      'XTTE1000',
      'XTTE1000',
      'XTTE1000',
    ]);
  });
});

describe('running a body for each item', () => {
  it('locates an error the body raises synchronously at the instruction that raised it', () => {
    const declarations = rootTemplate(`<xsl:for-each select="1, 2">
<xsl:element name="{if (. = 2) then '1bad' else 'ok'}"/></xsl:for-each>`);
    const line = lineOf(declarations, '1bad');
    const error = errorOf(() => transform(declarations));
    expect([error?.code, error?.location?.line]).toEqual(['XTDE0820', line]);
  });
});
