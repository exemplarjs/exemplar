import { describe, expect, it } from 'vitest';
import { XdmNode } from '@exemplarjs/xdm';
import { XPathCompiler, XPathErrorCode, XPathException } from '@/index';
import { BOOKS } from './fixtures.ts';
import { METHODS } from './methods.ts';
import { COMPILER_OPTIONS } from './regimes.ts';

const compiler = new XPathCompiler(COMPILER_OPTIONS);

/** The error an evaluation raises, by the methods of a regime. */
async function raisedBy(methods: (typeof METHODS)[number], expression: string): Promise<XPathException> {
  const error: unknown = await methods.call('evaluate', compiler.compile(expression, { variables: [] }), BOOKS).then(
    () => undefined,
    (error_: unknown) => error_
  );
  if (!(error instanceof XPathException)) throw new TypeError(`${expression} raised no XPathException`);
  return error;
}

describe('XPathException, compiling', () => {
  it('has the code, the description, the span and the position of a static error, and a message of all of them', () => {
    let error: unknown;
    try {
      compiler.compile('for $b in //book\nreturn $b/@id +');
    } catch (error_) {
      error = error_;
    }
    expect(error).toBeInstanceOf(XPathException);
    expect(error).toBeInstanceOf(Error);
    const exception = error as XPathException;
    expect(exception.name).toBe('XPathException');
    expect(exception.code).toBe(XPathErrorCode.SYNTAX_ERROR);
    expect(exception.offset).toEqual({ start: 32, end: 32 });
    expect(exception.position).toEqual({ line: 2, column: 16 });
    expect(exception.value).toBeUndefined();
    expect(exception.message).toBe(`XPST0003: ${exception.description} at line 2, column 16`);
  });
});

describe.each(METHODS)('XPathException, $name', (methods) => {
  it('has the code, description and value fn:error is given, and no place in the text', async () => {
    const error = await raisedBy(methods, "error(QName('urn:app', 'app:E1'), 'no stock', (//book[1], 42))");
    expect(error.code).toBe('Q{urn:app}E1');
    expect(error.description).toBe('no stock');
    expect(error.message).toBe('Q{urn:app}E1: no stock');
    expect(error.offset).toBeUndefined();
    expect(error.position).toBeUndefined();
    const [book, number] = error.value as unknown[];
    expect(book).toBeInstanceOf(XdmNode);
    expect((book as XdmNode).localName).toBe('book');
    expect(number).toMatchObject({ value: 42n });
  });

  it('has the standard code of an error in the err namespace, as fn:error names it', async () => {
    const error = await raisedBy(methods, "error(xs:QName('err:FOER0000'), 'stop')");
    expect([error.code, error.description, error.value]).toEqual(['FOER0000', 'stop', undefined]);
  });

  it('is raised for errors of the data model, with their code', async () => {
    const error = await raisedBy(methods, "xs:date('2024-02-30')");
    expect([error.code, error.description]).toEqual(['FORG0001', '"2024-02-30" is not a valid xs:date']);
  });
});
