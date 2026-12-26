import { isNode, type NamespaceBinding, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import {
  appendItems,
  createNamespaceNode,
  createTextNode,
  sequenceOf,
  SingletonSequence,
} from '@exemplarjs/xdm/internal';
import { XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { recordCopySource } from '@/runtime/indexes/accumulators';
import { type CopyOptions, Output, type SequenceRole, type UnescapedRanges } from '@/runtime/output/output';
import { INITIAL_TREE_NODES, TreeOutput } from '@/runtime/output/tree-output';
import type { Transform } from '@/runtime/transform/transform';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, DOCUMENT, NAMESPACE, TEXT } = NodeKind;

/**
 * Keeps what instructions construct as the items of a sequence: each element, text node or other
 * node at the top becomes an item, a tree of its own, and the items of `xsl:sequence` stay as they are.
 */
export class SequenceOutput extends Output {
  readonly items: XdmItem[] = [];
  /** The tree of the node being constructed at the top, and how deep in it the output is. */
  #currentTree: TreeOutput | undefined;
  #depth = 0;
  /** The output the tree of each node at the top is built with, one after another; made for the first. */
  #reusableTree: TreeOutput | undefined;

  /** The run: its pool keeps attributes constructed on their own, and it notes copies that keep accumulators. */
  readonly #transform: Transform;

  /** The base URI of the trees it builds: that of the instruction whose value it keeps. */
  readonly #baseURI: string | undefined;
  /** The base URI of the node the next tree is a copy of, null where it has none; undefined when it is no copy. */
  #copiedBaseURI: string | null | undefined;

  /** A sequence output of a run, whose trees take its role and its names. */
  constructor(
    transform: Transform,
    role: SequenceRole,
    unescapedRanges: UnescapedRanges | undefined,
    baseURI?: string
  ) {
    super(transform.names, role, unescapedRanges);
    this.#transform = transform;
    this.#baseURI = baseURI;
  }

  /** The reusable tree, reset for a node at the top; its base URI is that of the node it copies, or the sequence's. */
  #acquireTree(): TreeOutput {
    let tree = this.#reusableTree;
    if (tree === undefined) {
      tree = new TreeOutput(this.names, this.role, this.unescapedRanges, INITIAL_TREE_NODES);
      this.#reusableTree = tree;
    } else tree.reset();
    // A copy keeps the base URI of the node copied, or has none where that has none.
    tree.baseURI = this.#copiedBaseURI === undefined ? this.#baseURI : (this.#copiedBaseURI ?? undefined);
    this.#copiedBaseURI = undefined;
    return tree;
  }

  override setCopiedBaseURI(node: XdmNode): void {
    if (this.#depth === 0) this.#copiedBaseURI = node.baseURI;
  }

  /** Whether it is at its top, where it keeps what it is given as items rather than as content. */
  get isAtTop(): boolean {
    return this.#depth === 0;
  }

  /** Whether anything written to it shows: a node being built, or items kept. */
  get hasContent(): boolean {
    return this.#depth > 0 || this.items.length > 0;
  }

  /** Takes back everything written to it, the node being built too. */
  clear(): void {
    this.items.length = 0;
    this.#currentTree = undefined;
    // An unfinished tree still holds its open elements, so it cannot build another.
    this.#reusableTree = undefined;
    this.#depth = 0;
    this.#copiedBaseURI = undefined;
  }

  /** Starts a tree for a node at the top, or goes one deeper in the one being built; `#leave` comes back. */
  #enter(): TreeOutput {
    if (this.#depth++ === 0) this.#currentTree = this.#acquireTree();
    return this.#currentTree as TreeOutput;
  }

  /** Leaves a node; at the top, its tree is finished and its root becomes an item. */
  #leave(): void {
    if (--this.#depth > 0) return;
    this.items.push((this.#currentTree as TreeOutput).finish());
    this.#currentTree = undefined;
  }

  /** The items kept, as a value. */
  finishValue(): XdmValue {
    return sequenceOf(this.items);
  }

  startDocument(): void {
    this.#enter().startDocument();
  }

  endDocument(): void {
    (this.#currentTree as TreeOutput).endDocument();
    this.#leave();
  }

  startElement(qualifiedName: string, namespaceURI: string): void {
    this.#enter().startElement(qualifiedName, namespaceURI);
  }

  copyNamespaces(namespaces: readonly NamespaceBinding[]): void {
    (this.#currentTree as TreeOutput).copyNamespaces(namespaces);
  }

  endElement(): void {
    (this.#currentTree as TreeOutput).endElement();
    this.#leave();
  }

  attribute(qualifiedName: string, namespaceURI: string, value: string): void {
    if (this.#currentTree === undefined)
      this.items.push(this.#transform.attributePool.attribute(qualifiedName, namespaceURI, value));
    else this.#currentTree.attribute(qualifiedName, namespaceURI, value);
  }

  namespace(prefix: string, namespaceURI: string): void {
    if (this.#currentTree === undefined) this.items.push(createNamespaceNode(this.names, prefix, namespaceURI));
    else this.#currentTree.namespace(prefix, namespaceURI);
  }

  text(value: string): void {
    const tree = this.#currentTree;
    // A text node at the top is a tree of its own, kept even when it has no text.
    if (tree === undefined) this.items.push(createTextNode(this.names, value));
    else tree.text(value);
  }

  override rawText(value: string): void {
    if (value === '') return this.text(value);
    this.#enter().rawText(value);
    this.#leave();
  }

  comment(content: string): void {
    this.#enter().comment(content);
    this.#leave();
  }

  processingInstruction(target: string, data: string): void {
    this.#enter().processingInstruction(target, data);
    this.#leave();
  }

  append(value: XdmValue): void {
    if (this.#currentTree !== undefined) return this.#currentTree.append(value);
    appendItems(this.items, value);
  }

  override checkAppend(value: XdmValue): void {
    this.#currentTree?.checkAppend(value);
  }

  detachNamespaces(): void {
    this.#currentTree?.detachNamespaces();
  }

  appendCopies(value: XdmValue, options: CopyOptions): void {
    if (this.#currentTree !== undefined) return this.#currentTree.appendCopies(value, options);
    for (let position = 0; position < value.length; position++) {
      const item = value.at(position) as XdmItem;
      if (!isNode(item)) this.items.push(item);
      else if (item.kind === ATTRIBUTE) this.attribute(String(item.nodeName), item.namespaceURI, item.stringValue);
      else if (item.kind === NAMESPACE) this.namespace(item.localName, item.stringValue);
      // A text node with no text is kept as one, which a tree would drop.
      else if (item.kind === TEXT && item.isBlank && item.stringValue === '') this.text('');
      else this.#copyTree(item, options);
    }
  }

  override copyUnparsedEntities(document: XdmNode): void {
    this.#currentTree?.copyUnparsedEntities(document);
  }

  /** A copy of a node with its subtree as an item: a document with the unparsed entities its DTD declared. */
  #copyTree(node: XdmNode, options: CopyOptions): void {
    const isDocument = node.kind === DOCUMENT;
    // An element with an xml:base of its own takes its base from that, resolved where the copy is made.
    if (isDocument || node.attribute('base', XML_NAMESPACE) === undefined) this.setCopiedBaseURI(node);
    const tree = this.#acquireTree();
    if (isDocument) {
      tree.startDocument();
      tree.appendCopies(sequenceOf(node.children()), options);
      tree.endDocument();
      tree.copyUnparsedEntities(node);
    } else tree.appendCopies(new SingletonSequence(node), options);
    const copy = tree.finish();
    this.items.push(copy);
    // A copy that keeps its accumulators is noted with the node it is of, where their values are read.
    if (options.copiesAccumulators) recordCopySource(this.#transform, copy, [], node);
  }
}
