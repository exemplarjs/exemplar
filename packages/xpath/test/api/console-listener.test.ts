import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { XPathCompiler } from '@/index';

/** The lines written with `console.log` during a test. */
let written: string[];

beforeEach(() => {
  written = [];
  vi.spyOn(console, 'log').mockImplementation((text: string) => void written.push(text));
});

afterEach(() => void vi.restoreAllMocks());

const compiler = new XPathCompiler();

describe('an evaluation given no listener', () => {
  it('writes what fn:trace is called with to the console, its label first when it has one', () => {
    compiler.compile('trace((1, "two"), "numbers"), trace(3.5), trace(())').evaluate();
    expect(written).toEqual(['numbers: 1, two', '3.5', '']);
  });

  it('says what kind of function an item with no string value is', () => {
    compiler.compile('trace(map { "a": 1 }), trace([1, 2]), trace(name#0)').evaluate();
    expect(written).toEqual(['the map', 'the array', 'fn:name#0']);
  });
});

describe('an evaluation given a listener', () => {
  it('writes nothing to the console', () => {
    compiler.compile('trace(1)').evaluate(null, { listener: {} });
    expect(written).toEqual([]);
  });
});
