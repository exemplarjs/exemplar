import { describe, expect, it } from 'vitest';
import { StylesheetCompiler } from '@/compile/stylesheet-compiler';

describe('the requirements of a stylesheet that uses a package', () => {
  it('include those of the package, and a flag that either sets', () => {
    const usingCompiler = new StylesheetCompiler();
    const packageCompiler = new StylesheetCompiler({ packageCompiler: new StylesheetCompiler(), usingCompiler });
    usingCompiler.requirements.resultHrefs.add('a.xml');
    usingCompiler.requirements.globalIndexesReadSynchronously.add(0);
    packageCompiler.requirements.tracksOutputState = true;
    packageCompiler.requirements.mayWritePrincipalResult = true;
    packageCompiler.requirements.resultHrefs.add('b.xml');
    packageCompiler.requirements.resourcesReadSynchronously.add('b.xml');
    packageCompiler.requirements.globalIndexesReadSynchronously.add(1);
    const { requirements } = usingCompiler;
    expect([requirements.tracksOutputState, requirements.mayWritePrincipalResult]).toEqual([true, true]);
    expect([...requirements.resultHrefs]).toEqual(['a.xml', 'b.xml']);
    expect([...requirements.resourcesReadSynchronously]).toEqual(['b.xml']);
    expect([...requirements.globalIndexesReadSynchronously]).toEqual([0, 1]);
  });

  it('are its own for a package that no stylesheet uses', () => {
    const compiler = new StylesheetCompiler();
    expect(new StylesheetCompiler({ packageCompiler: compiler }).requirements).not.toBe(compiler.requirements);
  });
});
