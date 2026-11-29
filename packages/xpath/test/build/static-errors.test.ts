import { describe, expect, it } from 'vitest';
import { BuildContext } from '@/build/build-context';
import { build } from '@/build/builder';
import { FunctionLibrary } from '@/functions/function-library';
import { StaticContext } from '@/static/static-context';
import { parseXPath } from '@/syntax/parser';
import { buildContextFor, built } from '../helpers/build.ts';

describe('the static errors the builder raises', () => {
  it('are XPST0008 for a variable not declared and XPST0017 for a function that does not exist', () => {
    expect(() => built('$none')).toThrow('XPST0008: The variable $none is not declared');
    expect(() => built('none(1)')).toThrow('XPST0017: There is no function none#1');
  });

  it('give the reason a library has for a function it lacks', () => {
    const { staticContext } = buildContextFor('');
    const explaining = new StaticContext({
      text: 'none()',
      namespaces: new Map(),
      defaultElementNamespace: '',
      baseURI: undefined,
      defaultCollation: staticContext.defaultCollation,
      functions: new FunctionLibrary(() => 'it is in another group'),
      variables: new Map(),
      compilerState: staticContext.compilerState,
    });
    const building = (): unknown => build(parseXPath('none()'), new BuildContext(explaining, 0));
    expect(building).toThrow('There is no function none#0: it is in another group');
  });
});
