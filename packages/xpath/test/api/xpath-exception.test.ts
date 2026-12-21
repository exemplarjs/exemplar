import { describe, expect, it } from 'vitest';
import { errorAt, isStackOverflow, spanOf, stackOverflowError, xpathError } from '@/api/xpath-exception';
import { defineFunction } from '@/functions/signatures';
import { ExemplarErrorCode, XPathErrorCode, XPathCompiler, XPathException } from '@/index';
import { errorOf } from '../helpers/evaluate.ts';

describe('XPathException', () => {
  it('carries its code, its description and, when it has one, the span of text where it was found', () => {
    const error = new XPathException(XPathErrorCode.SYNTAX_ERROR, 'Bad', { start: 4, end: 5 }, 'a\nbcd');
    expect(error).toMatchObject({
      name: 'XPathException',
      code: 'XPST0003',
      description: 'Bad',
      location: { line: 2, column: 3, offset: 4, endOffset: 5 },
    });
    expect(error.message).toBe('XPST0003: Bad at line 2, column 3');
  });

  it('keeps only the start and end of the span it is given', () => {
    const token = { start: 1, end: 3, text: 'bc' };
    expect(spanOf(new XPathException(XPathErrorCode.SYNTAX_ERROR, 'Bad', token, 'abcd'))).toEqual({ start: 1, end: 3 });
  });

  it('leaves the location out when it was not found in the text', () => {
    const error = new XPathException(XPathErrorCode.TYPE_MISMATCH, 'Bad');
    expect(error).toMatchObject({ description: 'Bad', location: undefined, message: 'XPTY0004: Bad' });
  });

  it('is thrown without a stack trace by xpathError', () => {
    const caught = errorOf(() => xpathError(XPathErrorCode.SYNTAX_ERROR, 'Bad', { start: 0, end: 1 }, 'x'));
    expect(caught).toBeInstanceOf(XPathException);
    // No stack frames, in V8's format or WebKit's, which leaves no stack at all.
    expect(/\n\s+at |@/.test(caught.stack ?? '')).toBe(false);
  });
});

/** What a compile error of an expression says: its code and description, the text its span covers, and where that starts. */
function compileErrorOf(text: string): Record<string, unknown> | undefined {
  try {
    new XPathCompiler({ namespaces: { app: 'urn:app' } }).compile(text);
  } catch (error) {
    const { code, description, location } = error as XPathException;
    return { code, description, found: location && text.slice(location.offset, location.endOffset), location };
  }
  return undefined;
}

describe('XPathException for errors in multi-line expressions', () => {
  it('points at a variable used outside the scope that bound it', () => {
    const text = `let $orders := //order[@status = 'open'],
    $totals := for $o in $orders
               return sum($o/line/(@qty * @price))
return
  if (count($orders) gt 0)
  then avg($totals) div $o
  else 0`;
    expect(compileErrorOf(text)).toEqual({
      code: 'XPST0008',
      description: 'The variable $o is not declared',
      found: '$o',
      location: { line: 6, column: 25, offset: 184, endOffset: 186 },
    });
  });

  it('points at the name of a function called with an arity it lacks, counting an arrow operand as an argument', () => {
    const arrow = `map {
  'open': count(//order[@status = 'open']),
  'late': count(//order[xs:date(@due) lt current-date()]),
  'value': sum(//order/@total) => round-half-even(2, 3)
}`;
    expect(compileErrorOf(arrow)).toEqual({
      code: 'XPST0017',
      description: 'There is no function round-half-even#3',
      found: 'round-half-even',
      location: { line: 4, column: 35, offset: 143, endOffset: 158 },
    });
    const nested = `for $customer in //customer
return
  string-join((
    $customer/name,
    substring($customer/@since)
  ), ' | ')`;
    expect(compileErrorOf(nested)).toMatchObject({
      description: 'There is no function substring#1',
      found: 'substring',
      location: { line: 5, column: 5 },
    });
    const prefixed = `//title
  => string-join(', ')
  => app:shout()`;
    expect(compileErrorOf(prefixed)).toMatchObject({
      description: 'There is no function app:shout#1',
      found: 'app:shout',
      location: { line: 3, column: 6 },
    });
    const reference = `let $fs := (
  upper-case#1,
  lower-case#2
)
return $fs`;
    expect(compileErrorOf(reference)).toMatchObject({
      code: 'XPST0017',
      found: 'lower-case',
      location: { line: 3, column: 3 },
    });
  });

  it('points at the whole name in a type that cannot be resolved', () => {
    const prefix = `let $parse := function($s as xs:string) as xs:integer {
    xs:integer(normalize-space($s))
  },
  $ids := //item/@id ! $parse(.)
return $ids[. instance of fx:integer]`;
    expect(compileErrorOf(prefix)).toEqual({
      code: 'XPST0081',
      description: 'The prefix "fx" is not bound to a namespace',
      found: 'fx:integer',
      location: { line: 5, column: 27, offset: 156, endOffset: 166 },
    });
    const cast = `//payment[
  @amount castable as xs:decimal and
  xs:decimal(@amount) cast as xs:money gt 100
]`;
    expect(compileErrorOf(cast)).toMatchObject({
      code: 'XPST0051',
      description: 'money is not a known atomic type',
      found: 'xs:money',
      location: { line: 3, column: 31 },
    });
    const quantified = `every $v in (1, 2.5, 'x')
satisfies
  $v instance of xs:numbr`;
    expect(compileErrorOf(quantified)).toMatchObject({
      code: 'XPST0051',
      found: 'xs:numbr',
      location: { line: 3, column: 18 },
    });
    const reserved = `//a
  /Q{http://www.w3.org/2000/xmlns/}b`;
    expect(compileErrorOf(reserved)).toMatchObject({
      code: 'XQST0070',
      found: 'Q{http://www.w3.org/2000/xmlns/}b',
      location: { line: 2, column: 4 },
    });
  });

  it('spans what is never closed from where it opens to the end of the text', () => {
    const string = `concat(
  'first line,
   still the string,
  //missing`;
    expect(compileErrorOf(string)).toEqual({
      code: 'XPST0003',
      description: 'A string is not closed',
      found: "'first line,\n   still the string,\n  //missing",
      location: { line: 2, column: 3, offset: 10, endOffset: 55 },
    });
    const comment = `count(//item) (: count them all
  (: nested :) and the end is never
  written`;
    expect(compileErrorOf(comment)).toMatchObject({
      description: 'A comment is not closed with ":)"',
      found: '(: count them all\n  (: nested :) and the end is never\n  written',
      location: { line: 1, column: 15 },
    });
  });

  it('gives an empty span at the end of the text when the expression stops too soon', () => {
    const text = `if (//item)
then
  'some'`;
    expect(compileErrorOf(text)).toEqual({
      code: 'XPST0003',
      description: 'Expected "else", but found the end of the expression',
      found: '',
      location: { line: 3, column: 9, offset: 25, endOffset: 25 },
    });
  });

  it('counts CR LF, CR and LF each as one line end, and a tab as one column', () => {
    expect(compileErrorOf('for $a in (1, 2, 3)\r\nreturn\r\n  $a * $b')).toMatchObject({
      found: '$b',
      location: { line: 3, column: 8, offset: 36, endOffset: 38 },
    });
    expect(compileErrorOf('for $a in (1, 2, 3)\rreturn\r  $a +')).toMatchObject({
      found: '',
      location: { line: 3, column: 7 },
    });
    // The line end inside the comment counts too.
    expect(compileErrorOf('let $x := 1 (: one\n:)\n\t, $y := 2\n\treturn $x +* $y')).toMatchObject({
      description: 'Expected an operator or the end of the expression, but found "$"',
      found: '$',
      location: { line: 4, column: 15 },
    });
  });

  it('counts columns in code units, as offsets are, a character beyond the BMP as two', () => {
    const text = `let $label := 'a'
return
  '\u{1F600}' || $ghost`;
    expect(compileErrorOf(text)).toEqual({
      code: 'XPST0008',
      description: 'The variable $ghost is not declared',
      found: '$ghost',
      location: { line: 3, column: 11, offset: 35, endOffset: 41 },
    });
  });

  it('points at the token where the grammar goes wrong', () => {
    const axis = `//section
  /descendant::para
  /sideways::note`;
    expect(compileErrorOf(axis)).toMatchObject({
      description: 'Expected an axis name, but found "sideways"',
      found: 'sideways',
      location: { line: 3, column: 4 },
    });
    expect(compileErrorOf('(1, 2,\n 3))\n')).toMatchObject({
      found: ')',
      location: { line: 2, column: 4, offset: 10, endOffset: 11 },
    });
    const reserved = `let $n := 5
return
  item(1)`;
    expect(compileErrorOf(reserved)).toMatchObject({
      description: '"item" cannot name a function without a prefix',
      found: 'item',
      location: { line: 3, column: 3 },
    });
    const number = `let $n := 10
return $n
  + 3div 2`;
    expect(compileErrorOf(number)).toMatchObject({
      description: 'A number must be followed by a space or a symbol',
      found: 'd',
      location: { line: 3, column: 6 },
    });
  });

  it('spans the whole of a parameter declared twice', () => {
    const text = `let $f := function(
    $a as xs:integer,
    $a as xs:integer
  ) { $a }
return $f(1, 2)`;
    expect(compileErrorOf(text)).toEqual({
      code: 'XQST0039',
      description: 'The parameter $a is declared twice',
      found: '$a as xs:integer',
      location: { line: 3, column: 5, offset: 46, endOffset: 62 },
    });
  });
});

describe('XPathException for errors raised while running', () => {
  it('points at where the expression that raised it starts', () => {
    const text = 'for $n in (1, 2) return\n  $n idiv 0';
    const caught = errorOf(() => new XPathCompiler().compile(text).evaluate()) as XPathException;
    const offset = text.indexOf('$n idiv');
    expect(caught).toMatchObject({ code: 'FOAR0001', location: { line: 2, column: 3, offset, endOffset: offset } });
  });

  it('gives the column of the failing part of a one-line expression, counting code units', () => {
    const caught = errorOf(() => new XPathCompiler().compile('"é😀" || (1 idiv 0)').evaluate()) as XPathException;
    expect(caught.location).toMatchObject({ line: 1, column: 11, offset: 10 });
    expect(caught.message).toMatch(/at line 1, column 11$/);
  });
});

describe('errorAt', () => {
  it('locates an XPathException of any class that is not located, and leaves one a host has located', () => {
    class Unlocated extends XPathException {}
    class Located extends XPathException {
      override readonly location = { line: 1, column: 1, offset: 0 };
    }
    const error = errorAt(new Unlocated('FOER0000', 'Unlocated'), 3) as XPathException;
    expect(error.constructor).toBe(XPathException);
    expect(spanOf(error)).toEqual({ start: 3, end: 3 });
    const located = new Located('FOER0000', 'Located');
    expect(errorAt(located, 3)).toBe(located);
  });
});

describe('STACK_OVERFLOW, for calls nested deeper than the stack allows', () => {
  /** The engine's own error for a full call stack, as calls nested too deep raise it. */
  const overflow = (() => {
    // Not a tail call, which an engine with proper tail calls, as JavaScriptCore, runs forever.
    const recurse = (): number => recurse() + 1;
    try {
      return recurse();
    } catch (error) {
      return error;
    }
  })();
  const overflowFunction = defineFunction('fn:overflow() as item()*', () => {
    throw overflow;
  });
  const compiler = new XPathCompiler({ functions: [{ name: 'test', functions: [overflowFunction] }] });

  it('is raised by evaluate and evaluateAsync, also in a castable as expression or an inline function', async () => {
    for (const text of ['overflow()', 'overflow() castable as xs:integer', '(function () { overflow() })()']) {
      const executable = compiler.compile(text);
      expect(() => executable.evaluate()).toThrow(
        expect.objectContaining({ code: ExemplarErrorCode.STACK_OVERFLOW, constructor: XPathException })
      );
      await expect(executable.evaluateAsync()).rejects.toMatchObject({ code: ExemplarErrorCode.STACK_OVERFLOW });
    }
  });

  it("is known from the engine's own error for a full call stack, and from no other error", () => {
    const others = [new RangeError('Invalid array length'), stackOverflowError(), 'Maximum call stack size exceeded'];
    expect([isStackOverflow(overflow), ...others.map((other) => isStackOverflow(other))]).toEqual([
      true,
      false,
      false,
      false,
    ]);
  });
});
