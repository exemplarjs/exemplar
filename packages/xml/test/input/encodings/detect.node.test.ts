import { singleByte } from '@test/helpers/lexical';
import { describe, expect, it } from 'vitest';
import { collectGarbage, hasNoCollector } from '@exemplarjs/test-support/memory';
import { detectEncoding } from '@/input/encodings/detect';

/** The length of the long declaration a test reads, 2 MiB. */
const DECLARATION_LENGTH = 2_097_152;
/** The most bytes of memory to use for each byte of the declaration. */
const MEMORY_PER_BYTE = 8;
/** How often to measure a read, as a collection during one hides what it used. */
const READS = 6;

/** The memory in use, garbage included. */
function memoryNow(): number {
  const { heapUsed, external } = process.memoryUsage();
  return heapUsed + external;
}

/** The most memory a read used, out of several. */
function mostMemoryUsed(read: () => void): number {
  let most = 0;
  for (let i = 0; i < READS; i++) {
    collectGarbage();
    const before = memoryNow();
    read();
    most = Math.max(most, memoryNow() - before);
  }
  return most;
}

describe.skipIf(hasNoCollector)('the memory a long declaration takes to read', () => {
  it.each(['iso-8859-1', 'ibm037'])('is a few times its size in %s', (encoding) => {
    const declaration = `<?xml version="1.0"${' '.repeat(DECLARATION_LENGTH)}encoding="${encoding}"?>`;
    const head = singleByte(encoding, declaration);
    const used = mostMemoryUsed(() => {
      expect(detectEncoding(head, true).decoderName).toBe(encoding);
    });
    expect(used).toBeLessThan(DECLARATION_LENGTH * MEMORY_PER_BYTE);
  });
});
