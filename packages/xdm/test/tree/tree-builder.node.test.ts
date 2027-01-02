import { describe, expect, it } from 'vitest';
import {
  hasNoCollector,
  RETAINED_LIMIT,
  memoryInUse,
  memoryRetainedSince,
  RETAINED_TEXT_LENGTH,
} from '@exemplarjs/test-support/memory';
import { type Tree, TreeBuilder } from '@/index';

/** A string long enough that every engine slices it as a view of its source. */
const SLICED_TEXT = 'a-long-piece-of-the-input';
/** More attribute values than the builder copies in one group. */
const MORE_THAN_ONE_GROUP = 10_000;

/** Adds content to a started document, from slices of `source`. */
type BuildStep = (builder: TreeBuilder, source: string) => void;

/** A slice of the source; the source is passed, not captured, so optimized code cannot hold it as a constant. */
function piece(source: string): string {
  return source.slice(0, SLICED_TEXT.length);
}

/** Builds a document from slices of a freshly decoded source; only the tree leaves this frame. */
function treeFromSlices(step: BuildStep): Tree {
  const source = new TextDecoder().decode(
    new TextEncoder().encode(`${SLICED_TEXT}${'c'.repeat(RETAINED_TEXT_LENGTH)}`)
  );
  const builder = new TreeBuilder();
  builder.startDocument(null);
  builder.startElement(builder.names.code('e', ''));
  step(builder, source);
  builder.endElement();
  builder.endDocument();
  return builder.finish();
}

/** Adds `count` elements, each with an attribute. */
function elementsWithAttributes(count: number): BuildStep {
  return (builder, source) => {
    for (let i = 0; i < count; i++) {
      builder.startElement(builder.names.code('e', ''));
      builder.attribute(builder.names.code('a', ''), piece(source), 0);
      builder.endElement();
    }
  };
}

describe.skipIf(hasNoCollector)('a finished tree and the strings it was given', () => {
  it.each<[string, BuildStep]>([
    ['one attribute value', elementsWithAttributes(1)],
    ['more attribute values than one group', elementsWithAttributes(MORE_THAN_ONE_GROUP)],
    ['its only text', (builder, source) => builder.text(piece(source))],
    ['a comment', (builder, source) => builder.comment(piece(source))],
    [
      'a processing instruction',
      (builder, source) => builder.processingInstruction(builder.names.code('pi', ''), piece(source)),
    ],
    ['a declared prefix', (builder, source) => builder.namespace(piece(source), 'urn:x')],
    [
      'the base URI around it',
      (builder, source) => builder.setDocumentURIs(undefined, { startURI: undefined, references: [piece(source)] }),
    ],
    [
      'an element name',
      (builder, source) => {
        builder.startElement(builder.names.code(piece(source), ''));
        builder.endElement();
      },
    ],
  ])('does not keep them alive through %s', async (_what, step) => {
    const before = memoryInUse();
    const tree = treeFromSlices(step);
    expect(await memoryRetainedSince(before)).toBeLessThan(RETAINED_LIMIT);
    // The tree is still in use here.
    expect(tree.size).toBeGreaterThan(1);
  });
});
