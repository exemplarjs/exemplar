import { describe, expect, it } from 'vitest';
import { XsltCompiler } from '@/index';
import { xslPackage } from '../helpers/transform.ts';

describe('the name and version of a package (XSLT §3.5)', () => {
  it('are those its element gives, the version trimmed', () => {
    const compiled = new XsltCompiler().compilePackage(xslPackage('', 'name="urn:lib" package-version=" 2.1 "'));
    expect([compiled.name, compiled.version]).toEqual(['urn:lib', '2.1']);
  });

  it('are none and version 1 when it gives neither', () => {
    const compiled = new XsltCompiler().compilePackage(xslPackage('', ''));
    expect([compiled.name, compiled.version]).toEqual(['', '1']);
  });
});
