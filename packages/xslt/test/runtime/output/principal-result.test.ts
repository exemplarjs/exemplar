import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, type XdmItem } from '@exemplarjs/xdm';
import { type Output, OutputRole } from '@/runtime/output/output';
import type { OutputFormat } from '@/runtime/output/output-format';
import { PrincipalResult, resultURIOf } from '@/runtime/output/principal-result';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { TRANSFORM } from '../../helpers/patterns.ts';
import { BASE_URI, codeOf } from '../../helpers/transform.ts';

/** The output format `xsl:result-document` gives, which the result keeps. */
const FORMAT: OutputFormat = new Map([['method', 'text']]);

/** An output with nothing written to it that shows. */
const EMPTY_OUTPUT = { hasContent: false } as unknown as Output;

/** An output with something written to it that shows. */
const WRITTEN_OUTPUT = { hasContent: true } as unknown as Output;

/** A sequence output holding `items`. */
function sequenceOutputOf(...items: XdmItem[]): SequenceOutput {
  const sequence = new SequenceOutput(TRANSFORM, OutputRole.STAGED, undefined);
  sequence.items.push(...items);
  return sequence;
}

/** An item to write. */
const ITEM = XdmAtomicValue.string('x');

describe('the URI an xsl:result-document href names (XSLT §25.1)', () => {
  it.each([
    ['', `${BASE_URI}out.xml`, undefined],
    ['out.xml', `${BASE_URI}out.xml`, undefined],
    ['two.xml', `${BASE_URI}out.xml`, `${BASE_URI}two.xml`],
    ['two.xml', undefined, 'two.xml'],
  ])('is %j against the base output URI %s: %s, undefined for the principal result', (href, base, expected) => {
    expect(resultURIOf(href, base)).toBe(expected);
  });
});

describe('the principal result written by xsl:result-document (XTDE1490)', () => {
  it('is written to the output where the instruction runs, with its format, once', () => {
    const principal = new PrincipalResult();
    const current = EMPTY_OUTPUT;
    const written: Output[] = [];
    void principal.write(FORMAT, current, (out) => void written.push(out));
    expect([written, principal.format]).toEqual([[current], FORMAT]);
    expect(codeOf(() => principal.write(FORMAT, current, () => undefined))).toBe('XTDE1490');
  });

  it('raises XTDE1490 where something was written to it before', () => {
    expect(codeOf(() => new PrincipalResult().write(FORMAT, WRITTEN_OUTPUT, () => undefined))).toBe('XTDE1490');
  });

  it('with sequence output, gives its items, and raises XTDE1490 for items added after the instruction', () => {
    const sequence = sequenceOutputOf();
    const { items } = sequence;
    const principal = new PrincipalResult(sequence);
    void principal.write(FORMAT, EMPTY_OUTPUT, (out) => void (out as SequenceOutput).items.push(ITEM));
    expect(principal.close().length).toBe(1);
    items.push(ITEM);
    expect(codeOf(() => principal.close())).toBe('XTDE1490');
  });

  it('with sequence output that no instruction wrote, gives all its items', () => {
    expect(new PrincipalResult(sequenceOutputOf(ITEM, ITEM)).close().length).toBe(2);
  });

  it('counts the items once async content has been written', async () => {
    const sequence = sequenceOutputOf();
    const { items } = sequence;
    const principal = new PrincipalResult(sequence);
    await principal.write(FORMAT, EMPTY_OUTPUT, async () => void items.push(ITEM));
    expect(principal.close().length).toBe(1);
  });

  it('that fails leaves no items and no format, so that it may be written again (XSLT §8.3.1)', async () => {
    const error = new Error('failed');
    const sequence = sequenceOutputOf();
    const { items } = sequence;
    const principal = new PrincipalResult(sequence);
    const writeThenThrow = (): never => {
      items.push(ITEM);
      throw error;
    };
    expect(() => principal.write(FORMAT, EMPTY_OUTPUT, writeThenThrow)).toThrow(error);
    expect([items, principal.format]).toEqual([[], undefined]);
    const pending = principal.write(FORMAT, EMPTY_OUTPUT, async () => writeThenThrow());
    await expect(pending).rejects.toBe(error);
    expect([items, principal.format]).toEqual([[], undefined]);
    void principal.write(FORMAT, EMPTY_OUTPUT, () => void items.push(ITEM));
    expect(principal.close().length).toBe(1);
  });

  it('that fails where the instruction runs leaves no format', () => {
    const principal = new PrincipalResult();
    const fail = (): never => {
      throw new Error('failed');
    };
    expect(() => principal.write(FORMAT, EMPTY_OUTPUT, fail)).toThrow('failed');
    expect(principal.format).toBeUndefined();
  });
});
