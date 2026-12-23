import { QName } from '@exemplarjs/xml';
import { isAllWhitespace } from '@exemplarjs/xml/internal';
import { ANY_NODE, Axis, type NodeName, type NodeTest, passes } from '@/axes/axis';
import { kindName, NodeKind } from '@/node-kind';
import { baseURI } from '@/tree/base-uri';
import { inScopeNamespaces, type NamespaceBinding, namespaceForPrefix } from '@/tree/namespaces';
import { AttributeFlag, NO_NODE, type Tree } from '@/tree/tree';
import { XS, XS_NAMESPACE } from '@/types/built-in-types';
import { uncheckedAtomicValue, type XdmAtomicValue } from '@/values/atomic-value';
import { attributeOrNamespacePasses, nodeListOnAxis, nodesOnAxis } from './node-axes.ts';
import { compareOrder, namespacePosition, ownerOf } from './order.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, COMMENT, DOCUMENT, ELEMENT, NAMESPACE, PROCESSING_INSTRUCTION, TEXT } = NodeKind;

/** What no namespace binding is in scope at: any node but an element. */
const NO_BINDINGS: readonly NamespaceBinding[] = [];

const UNTYPED = new QName(XS_NAMESPACE, 'untyped', 'xs');
const UNTYPED_ATOMIC = new QName(XS_NAMESPACE, 'untypedAtomic', 'xs');

/**
 * A node of a Tree, with the XDM accessors: `nodeName`, `stringValue`, `parent`, `baseURI` and the
 * rest, as the data model defines them.
 *
 * ```ts
 * const document = new XdmDocumentBuilder().parse('<list><item id="a">one</item></list>');
 * const item = document.elementById('a');
 * item?.stringValue; // 'one'
 * item?.parent?.nodeName?.localName; // 'list'
 * ```
 *
 * A node is a small view of a tree: a kind, an index in the tree, and for a namespace node its
 * binding. Two views of one node are different objects, so compare nodes with `isSameNode`.
 * Elements, text, comments, processing instructions and documents are indexed in the tree's
 * node arrays, attributes in its attribute table, and a namespace node by its element.
 */
export class XdmNode {
  readonly tree: Tree;
  readonly kind: NodeKind;
  /** The node's index: in the tree's node arrays, its attribute table for an attribute, or its element's for a namespace. */
  readonly index: number;
  /** A namespace node's prefix and URI; null for other kinds. */
  readonly binding: NamespaceBinding | null;

  constructor(tree: Tree, kind: NodeKind, index: number, binding: NamespaceBinding | null = null) {
    this.tree = tree;
    this.kind = kind;
    this.index = index;
    this.binding = binding;
  }

  /** A view of a node in a tree's node arrays. */
  static of(tree: Tree, node: number): XdmNode {
    return new XdmNode(tree, tree.kind(node), node);
  }

  /** `dm:node-kind`: `element`, `attribute`, `text` and so on. */
  get kindName(): string {
    return kindName(this.kind);
  }

  /** `dm:node-name`: the name of an element, attribute, processing instruction or prefixed namespace node, else null. */
  get nodeName(): QName | null {
    switch (this.kind) {
      case ATTRIBUTE: {
        return this.tree.attributeName(this.index);
      }
      case NAMESPACE: {
        const prefix = (this.binding as NamespaceBinding).prefix;
        return prefix === '' ? null : new QName('', prefix);
      }
      default: {
        return this.tree.qName(this.index);
      }
    }
  }

  /** The local part of the node's name, or `''` for a node without one. */
  get localName(): string {
    return this.nodeName?.localName ?? '';
  }

  /** The namespace URI of the node's name, or `''`. */
  get namespaceURI(): string {
    return this.nodeName?.namespaceURI ?? '';
  }

  /** `dm:string-value`. */
  get stringValue(): string {
    switch (this.kind) {
      case ATTRIBUTE: {
        return this.tree.attributeValue(this.index);
      }
      case NAMESPACE: {
        return (this.binding as NamespaceBinding).uri;
      }
      default: {
        return this.tree.stringValue(this.index);
      }
    }
  }

  /** Whether the string value is empty or all whitespace; an element's or document's is not made to find out. */
  get isBlank(): boolean {
    const { kind } = this;
    return kind === ATTRIBUTE || kind === NAMESPACE ? isAllWhitespace(this.stringValue) : this.tree.isBlank(this.index);
  }

  /** `dm:parent`: the element of an attribute or namespace node, otherwise the parent; null for a root, and for an attribute that belongs to no element. */
  get parent(): XdmNode | null {
    // An attribute constructed on its own belongs to no element.
    const isAttributeOrNamespace = this.kind === ATTRIBUTE || this.kind === NAMESPACE;
    const parent = isAttributeOrNamespace ? ownerOf(this) : this.tree.parent(this.index);
    return parent === NO_NODE ? null : XdmNode.of(this.tree, parent);
  }

  /** The root of the node's tree, as `fn:root` finds it: usually its document node. */
  get root(): XdmNode {
    const owner = ownerOf(this);
    return owner === NO_NODE ? this : XdmNode.of(this.tree, this.tree.root(owner));
  }

  /** `dm:base-uri`, as XML Base gives it; null for a namespace node, or when none is known. */
  get baseURI(): string | null {
    const owner = ownerOf(this);
    return this.kind === NAMESPACE || owner === NO_NODE ? null : baseURI(this.tree, owner);
  }

  /** `dm:document-uri`: the URI a document node was read from, null for other nodes. */
  get documentURI(): string | null {
    return this.kind === DOCUMENT ? this.tree.documentURI : null;
  }

  /** `dm:is-id`: whether an attribute is an ID, declared in the DTD or as `xml:id`. */
  get isId(): boolean {
    return this.kind === ATTRIBUTE && this.tree.hasAttributeFlag(this.index, AttributeFlag.ID);
  }

  /** `dm:is-idrefs`: whether the DTD declares an attribute IDREF or IDREFS. */
  get isIdrefs(): boolean {
    return this.kind === ATTRIBUTE && this.tree.hasAttributeFlag(this.index, AttributeFlag.IDREFS);
  }

  /** `dm:nilled`: false for an element, as untyped elements are never nilled; null for other nodes. */
  get nilled(): boolean | null {
    return this.kind === ELEMENT ? false : null;
  }

  /** `dm:type-name`: `xs:untyped` for elements, `xs:untypedAtomic` for attributes and text, otherwise null. */
  get typeName(): QName | null {
    if (this.kind === ELEMENT) return UNTYPED;
    if (this.kind === ATTRIBUTE || this.kind === TEXT) return UNTYPED_ATOMIC;
    return null;
  }

  /** `dm:typed-value`: the string value as `xs:untypedAtomic`, or as `xs:string` for a comment, processing instruction or namespace node. */
  get typedValue(): XdmAtomicValue {
    // A node's string value is text from a tree, which every string type can hold unchecked.
    return uncheckedAtomicValue(this.hasUntypedValue ? XS.untypedAtomic : XS.string, this.stringValue);
  }

  /** Whether the typed value is `xs:untypedAtomic`: for every kind but comments, processing instructions and namespace nodes. */
  get hasUntypedValue(): boolean {
    const { kind } = this;
    return kind !== COMMENT && kind !== PROCESSING_INSTRUCTION && kind !== NAMESPACE;
  }

  /**
   * The nodes on an axis, in its order, that pass a test. A name keeps the elements of that name,
   * or on the attribute axis the attributes: `node.axis(Axis.CHILD, 'title')`.
   */
  axis(axis: Axis, test: NodeTest | NodeName | string = ANY_NODE): Iterable<XdmNode> {
    return nodesOnAxis(this, axis, this.#testFor(axis, test));
  }

  /** The node test for a name on an axis, whose kind is the axis's own: attributes on the attribute axis, else elements. */
  #testFor(axis: Axis, test: NodeTest | NodeName | string): NodeTest {
    if (typeof test !== 'string' && 'kind' in test) return test;
    const { localName, namespaceURI = '' } = typeof test === 'string' ? { localName: test } : test;
    const kind = axis === Axis.ATTRIBUTE ? ATTRIBUTE : ELEMENT;
    return { kind, name: this.tree.names.lookup(namespaceURI, localName) };
  }

  /** `dm:children`: the node's children in document order. */
  children(): XdmNode[] {
    return nodeListOnAxis(this, Axis.CHILD, ANY_NODE);
  }

  /** `dm:attributes`: an element's attributes, without namespace declarations. */
  attributes(): XdmNode[] {
    return nodeListOnAxis(this, Axis.ATTRIBUTE, ANY_NODE);
  }

  /** The value of an element's attribute with a local name and, when it has one, a namespace URI; undefined when there is none. */
  attribute(localName: string, namespaceURI = ''): string | undefined {
    if (this.kind !== ELEMENT) return undefined;
    const { tree, index } = this;
    const limit = tree.attributeLimit(index);
    // Names are compared as text, as an element has few attributes and looking a name up hashes it.
    for (let attribute = tree.firstAttribute(index); attribute < limit; attribute++) {
      const name = tree.attributeName(attribute);
      if (name.localName === localName && name.namespaceURI === namespaceURI) return tree.attributeValue(attribute);
    }
    return undefined;
  }

  /** The value of an attribute on this node or the nearest ancestor that has it, as `xml:lang` and `xml:space` apply; undefined when none has. */
  inheritedAttribute(localName: string, namespaceURI = ''): string | undefined {
    let value = this.attribute(localName, namespaceURI);
    for (let node = this.parent; value === undefined && node !== null; node = node.parent)
      value = node.attribute(localName, namespaceURI);
    return value;
  }

  /** Whether the node's name has a local name in a namespace URI, `''` (the default) for none; a node without a name has the local name `''`. */
  hasName(localName: string, namespaceURI = ''): boolean {
    const name = this.nodeName;
    return (name?.localName ?? '') === localName && (name?.namespaceURI ?? '') === namespaceURI;
  }

  /** Whether the node passes a node test, whatever its kind. */
  matches(test: NodeTest): boolean {
    const { kind } = this;
    return kind === ATTRIBUTE || kind === NAMESPACE
      ? attributeOrNamespacePasses(this, test)
      : passes(this.tree, this.index, test);
  }

  /** The namespaces in scope at an element, `xml` first; none for any other node. */
  inScopeNamespaces(): readonly NamespaceBinding[] {
    return this.kind === ELEMENT ? inScopeNamespaces(this.tree, this.index) : NO_BINDINGS;
  }

  /** The URI a prefix is bound to at an element, `''` for no default namespace; undefined for an unbound prefix or a node that is no element. */
  namespaceForPrefix(prefix: string): string | undefined {
    return this.kind === ELEMENT ? namespaceForPrefix(this.tree, this.index, prefix) : undefined;
  }

  /** `dm:namespace-nodes`: an element's namespace nodes, one per namespace in scope, `xml` first. */
  namespaceNodes(): XdmNode[] {
    return nodeListOnAxis(this, Axis.NAMESPACE, ANY_NODE);
  }

  /** The element in this node's document with an ID, as `fn:element-with-id` finds it, or null. */
  elementById(id: string): XdmNode | null {
    const element = this.tree.elementById(id);
    return element === NO_NODE ? null : XdmNode.of(this.tree, element);
  }

  /** `dm:unparsed-entity-system-id` of the node's document, or null when the DTD declares no such unparsed entity. */
  unparsedEntitySystemId(name: string): string | null {
    return this.tree.unparsedEntities.get(name)?.systemId ?? null;
  }

  /** `dm:unparsed-entity-public-id` of the node's document, or null when the entity is unknown or has none. */
  unparsedEntityPublicId(name: string): string | null {
    return this.tree.unparsedEntities.get(name)?.publicId || null;
  }

  /** Whether another node is this one or inside it: a descendant, or an attribute or namespace node of one; as DOM's `Node.contains`. */
  contains(other: XdmNode): boolean {
    if (other.tree !== this.tree) return false;
    if (this.kind === ATTRIBUTE || this.kind === NAMESPACE) return this.isSameNode(other);
    const owner = ownerOf(other);
    return owner >= this.index && owner < this.tree.end(this.index);
  }

  /**
   * An identifier of the node, the same each time it is asked and unique among the nodes of every
   * tree, as `fn:generate-id` gives it: ASCII letters and digits, starting with a letter.
   */
  generateId(): string {
    // A namespace node that belongs to no element is the only node of its tree.
    if (this.index === NO_NODE) return `t${this.tree.number}k${this.kind}`;
    const place = this.kind === NAMESPACE ? `n${namespacePosition(this)}` : '';
    return `t${this.tree.number}k${this.kind}i${this.index}${place}`;
  }

  /** Whether another view is of the same node. */
  isSameNode(other: XdmNode): boolean {
    return compareOrder(this, other) === 0;
  }

  /** Negative, zero or positive as this node comes before, is, or comes after another in document order. */
  compareOrder(other: XdmNode): number {
    return compareOrder(this, other);
  }
}
