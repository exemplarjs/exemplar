import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ErrorCode, XMLError, XMLInputFactory } from '@exemplarjs/xml';
import { cjkDecoders } from '@/index';
import { CHARSETS } from '@/tables.ts';

describe('a charset missing from the generated tables', () => {
  // GBK's entry reads as if it had not been generated.
  beforeEach(() => void vi.spyOn(CHARSETS, 'gbk', 'get').mockReturnValue(undefined as never));
  afterEach(() => void vi.restoreAllMocks());

  it('fails when its decoder is created', () => {
    expect(() => (cjkDecoders['gbk'] as () => unknown)()).toThrow(/No table for gbk/);
  });

  it('makes the reader report the encoding as unsupported', () => {
    const factory = new XMLInputFactory({ decoders: cjkDecoders });
    const data = new TextEncoder().encode('<?xml version="1.0" encoding="GBK"?><a/>');
    expect(() => factory.createStreamReader(data)).toThrow(XMLError);
    expect(() => factory.createStreamReader(data)).toThrow(
      expect.objectContaining({ code: ErrorCode.ENCODING_UNSUPPORTED })
    );
  });
});
