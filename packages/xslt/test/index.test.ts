import { describe, expect, it } from 'vitest';
import { InvalidArgumentError } from '@exemplarjs/xml';
import { itemsToJS, PromiseNotAwaitedError } from '@exemplarjs/xpath';
import * as index from '@/index';
import { stylesheet } from './helpers/transform.ts';

describe('the package', () => {
  it('exports the errors it throws, and the conversion of results to JavaScript', () => {
    expect(index).toMatchObject({ InvalidArgumentError, PromiseNotAwaitedError, itemsToJS });
  });

  it('gives a result that itemsToJS converts', () => {
    const executable = new index.XsltCompiler().compile(
      stylesheet(`<xsl:function name="f:values" visibility="public">
        <xsl:sequence select="1, 2.5, 'three', map { 'a': (1, 2) }, [4, ()]"/></xsl:function>`)
    );
    const values = [1, 2.5, 'three', new Map([['a', [1, 2]]]), [4, null]];
    expect(index.itemsToJS(executable.callFunction('Q{urn:f}values'))).toEqual(values);
  });
});
