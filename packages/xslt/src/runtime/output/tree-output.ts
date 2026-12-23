import { AttributeFlag, type NameTable, TreeBuilder, XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { DISABLE_ESCAPING, ENABLE_ESCAPING } from '@exemplarjs/xpath/internal';
import { ContentOutput } from '@/runtime/output/content-output';
import { OutputRole, type UnescapedRanges } from '@/runtime/output/output';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ID: ID_FLAG, NONE: NONE_FLAG } = AttributeFlag;
const { SERIALIZED, TEMPORARY } = OutputRole;

/** How many nodes a tree built by instructions starts with room for: most hold one item of a sequence or a variable's few nodes. */
export const INITIAL_TREE_NODES = 64;

/** Builds what instructions construct into a tree. */
export class TreeOutput extends ContentOutput {
  /** The base URI of the tree's root: that of the instruction constructing it, or the URI a final result is written to. */
  baseURI: string | undefined;
  /** The offsets of the text kept as written with escaping disabled, in pairs. */
  #treeUnescapedRanges: number[] | undefined;
  #builder: TreeBuilder;

  /**
   * A tree output for a role. Text written unescaped is marked as JAXP marks it in a final result
   * that is serialized, kept in `unescapedRanges` where items are kept, and plain text in a temporary tree.
   */
  constructor(
    names: NameTable,
    role: OutputRole,
    unescapedRanges: UnescapedRanges | undefined,
    expectedNodes?: number
  ) {
    super(names, role, unescapedRanges);
    this.#builder = new TreeBuilder(expectedNodes === undefined ? { names } : { names, expectedNodes });
  }

  /** The output of a document with a base URI, its document node started. */
  static ofDocument(
    names: NameTable,
    role: OutputRole,
    unescapedRanges?: UnescapedRanges,
    baseURI?: string
  ): TreeOutput {
    const tree = new TreeOutput(names, role, unescapedRanges, INITIAL_TREE_NODES);
    tree.baseURI = baseURI;
    tree.startDocument();
    return tree;
  }

  /** Starts another tree once the last is finished, so that one output builds a tree after another. */
  reset(): void {
    this.#builder = new TreeBuilder({ names: this.names, expectedNodes: INITIAL_TREE_NODES });
    this.#treeUnescapedRanges = undefined;
  }

  /** Ends the document being built and gives the finished tree's root. */
  finishDocument(): XdmNode {
    this.endDocument();
    return this.finish();
  }

  /** Ends the document being built and gives its node, as a value. */
  finishValue(): XdmValue {
    return new SingletonSequence(this.finishDocument());
  }

  /** The finished tree's root, with the base URI given to the tree when it has one. */
  finish(): XdmNode {
    if (this.baseURI !== undefined) this.#builder.setBaseURI(0, this.baseURI);
    const tree = this.#builder.finish();
    if (this.#treeUnescapedRanges !== undefined) this.unescapedRanges?.set(tree, this.#treeUnescapedRanges);
    this.#treeUnescapedRanges = undefined;
    return XdmNode.of(tree, 0);
  }

  protected override emitStartDocument(): void {
    this.#builder.startDocument(null);
  }

  protected override emitEndDocument(): void {
    this.#builder.endDocument();
  }

  protected emitStartElement(qualifiedName: string, _prefix: string, namespaceURI: string): void {
    this.#builder.startElement(this.names.code(qualifiedName, namespaceURI));
  }

  protected emitEndElement(): void {
    this.#builder.endElement();
  }

  protected emitNamespace(prefix: string, namespaceURI: string): void {
    this.#builder.namespace(prefix, namespaceURI);
  }

  protected emitAttribute(qualifiedName: string, namespaceURI: string, value: string): void {
    // An attribute named xml:id is an ID wherever it is constructed.
    const flags = qualifiedName === 'xml:id' ? ID_FLAG : NONE_FLAG;
    this.#builder.attribute(this.names.code(qualifiedName, namespaceURI), value, flags);
  }

  protected emitText(value: string): void {
    this.#builder.text(value);
  }

  protected override emitRawText(value: string): void {
    const builder = this.#builder;
    if (this.role === SERIALIZED) {
      builder.processingInstruction(this.names.code(DISABLE_ESCAPING, ''), '');
      builder.text(value);
      builder.processingInstruction(this.names.code(ENABLE_ESCAPING, ''), '');
      return;
    }
    const start = builder.textLength;
    builder.text(value);
    if (this.role === TEMPORARY) return;
    const ranges = (this.#treeUnescapedRanges ??= []);
    // Unescaped text right after unescaped text extends its range.
    if (ranges.at(-1) === start) ranges[ranges.length - 1] = start + value.length;
    else ranges.push(start, start + value.length);
  }

  /** Gives the tree the unparsed entities of a document it is a copy of; none where the copy is within other content. */
  override copyUnparsedEntities(document: XdmNode): void {
    if (!this.isAtTop) return;
    for (const [name, entity] of document.tree.unparsedEntities) this.#builder.addUnparsedEntity(name, entity);
  }

  protected emitComment(content: string): void {
    this.#builder.comment(content);
  }

  protected emitProcessingInstruction(target: string, data: string): void {
    this.#builder.processingInstruction(this.names.code(target, ''), data);
  }
}
