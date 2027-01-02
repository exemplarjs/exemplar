import { describe, expect, it } from 'vitest';
import { AttributeFlag, NameTable, NO_NAME, NO_NODE, NodeKind, type Tree, TreeBuilder } from '@/index';

describe('TreeBuilder', () => {
  it('numbers nodes in document order, with their parents and ends', () => {
    const builder = new TreeBuilder();
    const names = builder.names;
    builder.startDocument('urn:doc');
    builder.startElement(names.code('a', ''));
    builder.text('x');
    builder.startElement(names.code('b', ''));
    builder.endElement();
    builder.comment('c');
    builder.endElement();
    builder.endDocument();
    expect(builder.current).toBe(NO_NODE);
    const tree = builder.finish();
    expect(tree.size).toBe(5);
    expect([...tree.kinds.subarray(0, 5)]).toEqual([
      NodeKind.DOCUMENT,
      NodeKind.ELEMENT,
      NodeKind.TEXT,
      NodeKind.ELEMENT,
      NodeKind.COMMENT,
    ]);
    expect([...tree.parents.subarray(0, 5)]).toEqual([NO_NODE, 0, 1, 1, 1]);
    expect([...tree.ends.subarray(0, 5)]).toEqual([5, 5, 3, 4, 5]);
    expect(tree.documentURI).toBe('urn:doc');
  });

  it('joins adjacent text and makes no node for empty text', () => {
    const builder = new TreeBuilder();
    builder.startDocument(null);
    builder.startElement(builder.names.code('a', ''));
    builder.text('');
    builder.text('one');
    builder.text('');
    builder.text('two');
    builder.startElement(builder.names.code('b', ''));
    builder.endElement();
    builder.text('three');
    builder.endElement();
    builder.endDocument();
    const tree = builder.finish();
    expect(tree.size).toBe(5);
    expect(tree.stringValue(2)).toBe('onetwo');
    expect(tree.stringValue(4)).toBe('three');
    expect(tree.text).toBe('onetwothree');
  });

  it('starts new text after comments and processing instructions', () => {
    const builder = new TreeBuilder();
    builder.startDocument(null);
    builder.startElement(builder.names.code('a', ''));
    builder.text('x');
    builder.comment('c');
    builder.text('y');
    builder.processingInstruction(builder.names.code('pi', ''), 'data');
    builder.text('z');
    builder.endElement();
    builder.endDocument();
    const tree = builder.finish();
    expect(tree.size).toBe(7);
    expect([2, 3, 4, 5, 6].map((node) => tree.stringValue(node))).toEqual(['x', 'c', 'y', 'data', 'z']);
    expect(tree.qName(5)?.localName).toBe('pi');
    expect(tree.nameCode(3)).toBe(NO_NAME);
  });

  it('gives attributes and namespace declarations to the element just started', () => {
    const builder = new TreeBuilder();
    const names = builder.names;
    builder.startDocument(null);
    builder.startElement(names.code('a', ''));
    builder.namespace('p', 'urn:p');
    builder.attribute(names.code('id', ''), 'x', AttributeFlag.ID);
    builder.attribute(names.code('p:ref', 'urn:p'), 'y', AttributeFlag.IDREFS);
    builder.startElement(names.code('b', ''));
    builder.attribute(names.code('id', ''), 'z', 0);
    builder.endElement();
    builder.endElement();
    builder.endDocument();
    const tree = builder.finish();
    expect(tree.attributeCount).toBe(3);
    expect([tree.firstAttribute(1), tree.attributeLimit(1), tree.firstAttribute(2), tree.attributeLimit(2)]).toEqual([
      0, 2, 2, 3,
    ]);
    expect([tree.attributeOwner(1), tree.attributeName(1).toString(), tree.attributeValue(1)]).toEqual([
      1,
      'p:ref',
      'y',
    ]);
    expect(tree.hasAttributeFlag(0, AttributeFlag.ID)).toBe(true);
    expect(tree.hasAttributeFlag(1, AttributeFlag.ID)).toBe(false);
    expect(tree.hasAttributeFlag(1, AttributeFlag.IDREFS)).toBe(true);
    expect([...tree.namespaceOwners]).toEqual([1]);
    expect([tree.namespacePrefixes[0], tree.namespaceURIs[0]]).toEqual(['p', 'urn:p']);
  });

  it('grows its arrays as nodes and attributes are added', () => {
    const builder = new TreeBuilder({ expectedNodes: 1 });
    const names = builder.names;
    builder.startDocument(null);
    builder.startElement(names.code('root', ''));
    for (let i = 0; i < 5000; i++) {
      builder.startElement(names.code('item', ''));
      builder.attribute(names.code('n', ''), String(i), 0);
      builder.text(String(i % 10));
      builder.endElement();
    }
    builder.endElement();
    builder.endDocument();
    const tree = builder.finish();
    expect(tree.size).toBe(10_002);
    expect(tree.attributeCount).toBe(5000);
    expect(tree.attributeValue(4999)).toBe('4999');
    expect(tree.attributeOwner(4999)).toBe(10_000);
    expect(tree.stringValue(10_001)).toBe('9');
    expect(tree.stringValue(1)).toHaveLength(5000);
  });

  it('adds names to a table it is given', () => {
    const names = new NameTable();
    const builder = new TreeBuilder({ names });
    expect(builder.names).toBe(names);
  });

  it('records base URIs and unparsed entities, keeping the first entity of a name', () => {
    const builder = new TreeBuilder();
    builder.startDocument(null);
    builder.setBaseURI(0, 'urn:base');
    builder.addUnparsedEntity('e', { systemId: 'urn:one', publicId: '' });
    builder.addUnparsedEntity('e', { systemId: 'urn:two', publicId: '' });
    builder.endDocument();
    const tree = builder.finish();
    expect(tree.baseURIs.get(0)).toBe('urn:base');
    expect(tree.unparsedEntities.get('e')?.systemId).toBe('urn:one');
  });

  it.each([
    ['it is another', { startURI: 'urn:doc', references: ['urn:base'] }, 'urn:base'],
    ['it is unknown', { startURI: undefined, references: [] }, null],
    ['it is the same, which needs no entry', { startURI: 'urn:doc', references: [] }, undefined],
  ])('records the base URI around a document beside its URI, when %s', (_what, enclosingBase, expected) => {
    const builder = new TreeBuilder();
    builder.startDocument(null);
    builder.setDocumentURIs('urn:doc', enclosingBase);
    builder.endDocument();
    const tree = builder.finish();
    expect([tree.documentURI, tree.baseURIs.get(0)]).toEqual(['urn:doc', expected]);
  });

  it('keeps every attribute value as given, whatever its length or characters, across the groups it copies them in', () => {
    const builder = new TreeBuilder();
    const names = builder.names;
    // More values than the builder copies in one group: empty, short, long, and beyond Latin-1.
    const values = Array.from(
      { length: 10_000 },
      (_, i) => ['', 'x', `value ${i}`, `\u03A9\u{1F600} ${i}`][i % 4] ?? ''
    );
    builder.startDocument(null);
    for (const value of values) {
      builder.startElement(names.code('e', ''));
      builder.attribute(names.code('a', ''), value, 0);
      builder.endElement();
    }
    builder.endDocument();
    expect(builder.finish().attributeValues).toEqual(values);
  });

  it('refuses a second root, as a tree holds one document or element', () => {
    const builder = new TreeBuilder();
    builder.startElement(builder.names.code('r', ''));
    builder.endElement();
    expect(() => builder.startElement(builder.names.code('s', ''))).toThrow(RangeError);
    expect(() => builder.text('x')).toThrow(RangeError);
  });

  it('adds a text node with no text for one that stands on its own, once, and says how long its text is so far', () => {
    const builder = new TreeBuilder();
    expect(builder.textLength).toBe(0);
    builder.emptyText();
    builder.emptyText();
    const empty = builder.finish();
    expect([empty.size, empty.kinds[0], empty.stringValue(0)]).toEqual([1, NodeKind.TEXT, '']);
    const text = new TreeBuilder();
    text.startElement(text.names.code('a', ''));
    text.text('abc');
    text.emptyText();
    expect(text.textLength).toBe(3);
    text.text('de');
    text.endElement();
    expect(text.textLength).toBe(5);
    const tree = text.finish();
    expect([tree.size, tree.stringValue(1)]).toEqual([2, 'abcde']);
  });

  it('shares the structure of a document, a document holding one text node, and a lone text node, as skeletons, with trees of their kind', () => {
    /** A tree built by `build`. */
    const buildTree = (build: (builder: TreeBuilder) => void): Tree => {
      const builder = new TreeBuilder();
      build(builder);
      return builder.finish();
    };
    const buildDocument = (text?: string) =>
      buildTree((builder) => {
        builder.startDocument(null);
        if (text !== undefined) builder.text(text);
        builder.endDocument();
      });
    const [empty, alsoEmpty, one, two] = [buildDocument(), buildDocument(), buildDocument('one'), buildDocument('two')];
    expect(empty.kinds).toBe(alsoEmpty.kinds);
    expect(one.kinds).toBe(two.kinds);
    // Text of the same short length shares its offsets too; a long text has offsets of its own.
    expect(one.textOffsets).toBe(two.textOffsets);
    const long = buildDocument('x'.repeat(1000));
    expect([[...long.textOffsets.subarray(0, 3)], long.stringValue(1).length]).toEqual([[0, 0, 1000], 1000]);
    expect([one.size, one.kind(1), one.parent(1), one.stringValue(0), two.stringValue(1)]).toEqual([
      2,
      NodeKind.TEXT,
      0,
      'one',
      'two',
    ]);
    expect([empty.size, empty.stringValue(0), empty.ends[0]]).toEqual([1, '', 1]);
    const lone = buildTree((builder) => builder.text('alone'));
    const otherLone = buildTree((builder) => builder.emptyText());
    expect(lone.kinds).toBe(otherLone.kinds);
    expect([lone.size, lone.kind(0), lone.parent(0), lone.stringValue(0), otherLone.stringValue(0)]).toEqual([
      1,
      NodeKind.TEXT,
      NO_NODE,
      'alone',
      '',
    ]);
  });

  it('finishes a tree with no nodes', () => {
    const tree = new TreeBuilder().finish();
    expect([tree.size, [...tree.textOffsets], [...tree.attributeOffsets]]).toEqual([0, [0], [0]]);
  });

  it('keeps the document and its text node when a tree grows past them', () => {
    const builder = new TreeBuilder();
    const names = builder.names;
    builder.startDocument(null);
    builder.text('one');
    builder.startElement(names.code('e', ''));
    builder.text('two');
    builder.endElement();
    builder.endDocument();
    const tree = builder.finish();
    const firstEntries = (column: Int32Array | Uint8Array, length = 4) => [...column.subarray(0, length)];
    expect({
      kinds: firstEntries(tree.kinds),
      parents: firstEntries(tree.parents),
      ends: firstEntries(tree.ends),
      nameCodes: firstEntries(tree.nameCodes),
      textOffsets: firstEntries(tree.textOffsets, 5),
    }).toEqual({
      kinds: [NodeKind.DOCUMENT, NodeKind.TEXT, NodeKind.ELEMENT, NodeKind.TEXT],
      parents: [NO_NODE, 0, 0, 2],
      ends: [4, 2, 4, 4],
      nameCodes: [NO_NAME, NO_NAME, names.code('e', ''), NO_NAME],
      textOffsets: [0, 0, 3, 3, 6],
    });
    const commented = new TreeBuilder();
    commented.startDocument(null);
    commented.emptyText();
    commented.comment('c');
    commented.endDocument();
    const withComment = commented.finish();
    expect([
      withComment.size,
      firstEntries(withComment.kinds, 3),
      firstEntries(withComment.ends, 3),
      withComment.stringValue(2),
    ]).toEqual([3, [NodeKind.DOCUMENT, NodeKind.TEXT, NodeKind.COMMENT], [3, 2, 3], 'c']);
  });
});
