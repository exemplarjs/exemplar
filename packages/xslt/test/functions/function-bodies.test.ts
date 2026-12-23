import { describe, expect, it, vi } from 'vitest';
import { XdmMap } from '@exemplarjs/xdm';
import { PromiseNotAwaitedError } from '@exemplarjs/xpath';
import { XsltCompiler } from '@/index';
import {
  codeOf,
  errorOf,
  parse,
  rootTemplate,
  causeStackOverflow,
  stylesheet,
  transform,
  transformAsync,
} from '../helpers/transform.ts';

/** The declaration of an external function `f:ext` with the parameter and result types given, and no body. */
function externalDeclaration(parameterType: string, resultType = 'item()*'): string {
  return `<xsl:function name="f:ext" as="${resultType}" exemplar:external="yes"><xsl:param name="p" as="${parameterType}"/></xsl:function>`;
}

/** The serialized result of calling `f:ext` with an argument, bound to a JavaScript function. */
function callExternal(declarations: string, argument: string, implementation: (...args: never[]) => unknown): string {
  const body = rootTemplate(`<xsl:value-of select="f:ext(${argument})"/>`);
  return transform(declarations + body, '<doc/>', { externalFunctions: { 'Q{urn:f}ext': implementation } });
}

describe('a memoized stylesheet function (XSLT §10.3.8)', () => {
  /** A function that makes an element each time it runs, memoized with `cache="yes"`. */
  const MEMO_FUNCTION = `<xsl:function name="f:make" cache="yes"><xsl:param name="p"/><e/></xsl:function>`;

  it('runs afresh for an argument no key can hold, as a map', () => {
    expect(transform(MEMO_FUNCTION + rootTemplate(`<xsl:value-of select="f:make(map {}) is f:make(map {})"/>`))).toBe(
      'false'
    );
  });
});

describe('a stylesheet function body', () => {
  it('gives its effective boolean value and its string value where a call asks for them', () => {
    const declarations = `<xsl:function name="f:yes"><xsl:sequence select="'yes'"/></xsl:function>
      ${rootTemplate('<xsl:if test="f:yes()"><xsl:value-of select="string-length(f:yes())"/></xsl:if>')}`;
    expect(transform(declarations)).toBe('3');
  });
});

describe('an external function (exemplar:external)', () => {
  it('is given a list for a parameter that takes many items, else the item, or undefined for none', () => {
    const argumentsAsJSON = (...args: never[]) => JSON.stringify(args);
    expect(callExternal(externalDeclaration('xs:string*'), "('a', 'b')", argumentsAsJSON)).toBe('[["a","b"]]');
    expect(callExternal(externalDeclaration('xs:string+'), "'a'", argumentsAsJSON)).toBe('[["a"]]');
    expect(callExternal(externalDeclaration('xs:string?'), "'a'", argumentsAsJSON)).toBe('["a"]');
    expect(callExternal(externalDeclaration('xs:string?'), '()', argumentsAsJSON)).toBe('[null]');
  });

  it('runs its own body when no JavaScript function is bound to it', () => {
    const declarations = `<xsl:function name="f:ext" exemplar:external="yes"><xsl:sequence select="'own body'"/></xsl:function>`;
    expect(transform(declarations + rootTemplate('<xsl:value-of select="f:ext()"/>'))).toBe('own body');
  });

  it('raises XTDE1420, naming the argument, for a number JavaScript cannot hold', () => {
    const call = () => callExternal(externalDeclaration('xs:integer'), '9007199254740993', () => 1);
    expect(errorOf(call)).toMatchObject({
      code: 'XTDE1420',
      description:
        'Argument 1 of ext(): 9007199254740993 is too large for a JavaScript number; use a converter to bigint',
    });
  });

  it.each([new RangeError('Invalid time value'), new TypeError('Invalid time value')])(
    'raises XTDE1420, naming the argument, for what a converter throws, which xsl:try catches: %s',
    (cause) => {
      const toJS = () => {
        throw cause;
      };
      const callWith = (body: string) => () =>
        new XsltCompiler({ converters: { 'xs:string': { toJS } } })
          .compile(stylesheet(externalDeclaration('xs:string') + rootTemplate(body)))
          .transform(parse('<doc/>'), { externalFunctions: { 'Q{urn:f}ext': () => 1 }, listener: {} });
      const call = `<xsl:value-of select="f:ext('a')"/>`;
      expect(errorOf(callWith(call))).toMatchObject({
        code: 'XTDE1420',
        description: 'Argument 1 of ext(): Invalid time value',
        cause,
      });
      expect(callWith(`<xsl:try>${call}<xsl:catch>caught</xsl:catch></xsl:try>`)()).toContain('caught');
    }
  );

  it('rethrows any other error of converting an argument as it is, such as a full call stack', () => {
    const entriesSpy = vi.spyOn(XdmMap.prototype, 'entries').mockImplementation(() => {
      throw causeStackOverflow();
    });
    try {
      expect(codeOf(() => callExternal(externalDeclaration('map(*)'), 'map { 1: 1 }', () => 1))).toBe('STACK_OVERFLOW');
    } finally {
      entriesSpy.mockRestore();
    }
  });

  it('raises the code a thrown error carries, else XTDE1420 (XSLT §24.1.2)', () => {
    const callExternalThatThrows = (thrown: unknown) => () =>
      callExternal(externalDeclaration('item()*'), '1', () => {
        throw thrown;
      });
    const thrownValues = [{ code: 'Q{urn:x}Mine' }, new Error('plain'), { code: '' }, { code: 7 }, null];
    expect(thrownValues.map((value) => codeOf(callExternalThatThrows(value)))).toEqual([
      'Q{urn:x}Mine',
      'XTDE1420',
      'XTDE1420',
      'XTDE1420',
      'XTDE1420',
    ]);
  });

  it('converts its result to the declared type, FORG0001 for text that is no value of it', () => {
    expect(callExternal(externalDeclaration('item()*', 'xs:integer'), '1', () => 42)).toBe('42');
    expect(codeOf(() => callExternal(externalDeclaration('item()*', 'xs:integer'), '1', () => 'x'))).toBe('FORG0001');
  });

  it('raises XPTY0004, naming the function, for a result the declared type does not take', () => {
    const call = () => callExternal(externalDeclaration('item()*', 'xs:integer'), '1', () => [1, 2]);
    expect(errorOf(call)).toMatchObject({
      code: 'XPTY0004',
      description: expect.stringContaining('The result of ext() must be xs:integer') as string,
    });
  });

  it('refuses a promise in a synchronous run', () => {
    expect(() => callExternal(externalDeclaration('item()*'), '1', () => Promise.resolve(1))).toThrow(
      PromiseNotAwaitedError
    );
  });

  it('awaits a promise in an asynchronous run, and raises what it rejects with as a thrown error', async () => {
    const run = (implementation: () => unknown) =>
      transformAsync(
        `${externalDeclaration('item()*', 'xs:string')}${rootTemplate('<xsl:value-of select="f:ext(1)"/>')}`,
        '<doc/>',
        { externalFunctions: { 'Q{urn:f}ext': implementation } }
      );
    expect(await run(() => Promise.resolve('waited'))).toBe('waited');
    await expect(run(() => Promise.reject(new Error('rejected')))).rejects.toMatchObject({ code: 'XTDE1420' });
    await expect(
      run(() => Promise.reject(Object.assign(new Error('late'), { code: 'Q{urn:x}Late' })))
    ).rejects.toMatchObject({ code: 'Q{urn:x}Late' });
  });
});
