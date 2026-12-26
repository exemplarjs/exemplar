import {
  inScopeNamespaces,
  isArray,
  isAtomicValue,
  isNode,
  type NamespaceBinding,
  NodeKind,
  type Tree,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { copyDeclarations, TreeWalker } from '@exemplarjs/xdm/internal';
import { localPartOf, prefixOf, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { DISABLE_ESCAPING, ENABLE_ESCAPING, stringValueOf } from '@exemplarjs/xpath/internal';
import { dynamicError, failPostProcessing } from '@/errors';
import { qualifiedName } from '@/runtime/names';
import { NamespaceScope } from '@/runtime/output/namespace-scope';
import { type CopyOptions, Output, OutputRole } from '@/runtime/output/output';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, COMMENT, DOCUMENT, ELEMENT, NAMESPACE, PROCESSING_INSTRUCTION, TEXT } = NodeKind;
const { FINAL } = OutputRole;

/** How many entries each attribute held for an open start tag takes, and where its namespace and value are after its name. */
const ATTRIBUTE_STRIDE = 3;
const ATTRIBUTE_URI = 1;
const ATTRIBUTE_VALUE = 2;

/** What the start tag is as content is added, open or closed, and whether the last item was an atomic value, which a space separates from the next. */
const OPEN = 0;
const OPEN_AFTER_ATOMIC = 1;
const CLOSED = 2;
const CLOSED_AFTER_ATOMIC = 3;
type StartTagState = typeof OPEN | typeof OPEN_AFTER_ATOMIC | typeof CLOSED | typeof CLOSED_AFTER_ATOMIC;

/** Whether the start tag is open. */
const isOpen = (state: StartTagState): boolean => state < CLOSED;

/** Whether the last item was an atomic value. */
const isAfterAtomic = (state: StartTagState): boolean => state === OPEN_AFTER_ATOMIC || state === CLOSED_AFTER_ATOMIC;

/** The state after an atomic value is added: a space before it, after another, and its text close the start tag. */
function stateAfterAtomic(state: StartTagState, text: string): StartTagState {
  return state === OPEN && text === '' ? OPEN_AFTER_ATOMIC : CLOSED_AFTER_ATOMIC;
}

/** The state as it is, after no atomic value. */
const stateWithoutAtomic = (state: StartTagState): StartTagState => (isOpen(state) ? OPEN : CLOSED);

/** Whether a name's prefix breaks the rules for the XML namespace: it alone has `xml`, and nothing has `xmlns`. */
function misusesReservedPrefix(prefix: string, namespaceURI: string): boolean {
  return namespaceURI === XML_NAMESPACE ? prefix !== 'xml' : prefix === 'xml' || prefix === 'xmlns';
}

/**
 * What instructions construct as the content of a document or element: adjacent atomic values
 * become text separated by spaces, nodes are copied, a later attribute replaces an earlier one of
 * the same name, and elements and attributes get the namespace declarations their names need.
 * A subclass says where the content goes: into a tree, or to a writer.
 */
export abstract class ContentOutput extends Output {
  /** Whether the elements being copied leave behind the namespaces their names do not need. */
  #copiesWithoutNamespaces = false;
  /** Whether the start tag of the element just started is still to be written, and whether the last item was an atomic value. */
  #state: StartTagState = CLOSED;
  /** The attributes of the element just started, as name, namespace and value in turn, held until its start tag closes, so a later one can replace an earlier. */
  readonly #attributes: string[] = [];
  /** How much of `#attributes` is the open start tag's; the array is never emptied. */
  #attributesLength = 0;
  /** The namespace bindings in scope, and the open elements and documents they belong to. */
  readonly #scope = new NamespaceScope();
  /** The name of the element whose start tag is open, with its prefix and namespace. */
  #startName = '';
  #startPrefix = '';
  #startURI = '';
  /** Where its own namespace bindings begin. */
  #startMark = 0;
  /** The prefixes of the namespace nodes added to the open element, which no other namespace node can rebind. */
  readonly #namespaceNodePrefixes: string[] = [];
  /** The namespaces each open element was copied with, by its depth, until it ends; undefined for no copy or a document. */
  readonly #copiedNamespaces: (readonly NamespaceBinding[] | undefined)[] = [];
  /** The namespace nodes met in the value one `checkAppend` checks, by prefix; made when it meets one. */
  #checkedNamespaces: Map<string, string> | undefined;

  /** Writes the start of the outermost document; a writer's caller starts its document, with the declaration its output asks for. */
  protected emitStartDocument(): void {}
  /** Writes the end of the outermost document; a writer's caller ends it. */
  protected emitEndDocument(): void {}
  /** Writes a start tag whose namespaces are settled, before its namespaces and attributes. */
  protected abstract emitStartElement(qualifiedName: string, prefix: string, namespaceURI: string): void;
  /** Writes an end tag. */
  protected abstract emitEndElement(): void;
  /** Writes a namespace declaration of the start tag being written; an empty URI undeclares the prefix. */
  protected abstract emitNamespace(prefix: string, namespaceURI: string): void;
  /** Writes an attribute of the start tag being written, its prefix declared. */
  protected abstract emitAttribute(qualifiedName: string, namespaceURI: string, value: string): void;
  /** Writes text that is not empty. */
  protected abstract emitText(value: string): void;
  /** Writes a comment. */
  protected abstract emitComment(content: string): void;
  /** Writes a processing instruction that is no JAXP marker. */
  protected abstract emitProcessingInstruction(target: string, data: string): void;

  startDocument(): void {
    // A document within content adds its children to the content, where an empty one leaves the start tag open.
    const scope = this.#scope;
    if (scope.depth === 0) this.emitStartDocument();
    scope.enterDocument();
    this.#state = stateWithoutAtomic(this.#state);
  }

  endDocument(): void {
    const scope = this.#scope;
    scope.leave();
    if (scope.depth === 0) this.emitEndDocument();
    this.#state = stateWithoutAtomic(this.#state);
  }

  /** Whether what is written next is at the top: in the document a final result starts with, or in no node at all. */
  get isAtTop(): boolean {
    return this.#scope.depth <= 1;
  }

  /** Whether anything written to it shows: content as it is written shows only once it is inside a node. */
  get hasContent(): boolean {
    return !this.isAtTop;
  }

  /** Whether attributes and namespaces can be added: to the element just started, but not to a document inside it. */
  #canAddAttributes(): boolean {
    return isOpen(this.#state) && !this.#scope.isAtDocument;
  }

  /** Starts an element and declares its name's namespace; the start tag is written when it is closed, its namespaces settled. */
  startElement(qualifiedName: string, namespaceURI: string, prefix = prefixOf(qualifiedName)): void {
    const scope = this.#scope;
    if (misusesReservedPrefix(prefix, namespaceURI)) {
      const renamed = namespaceURI === XML_NAMESPACE ? 'xml' : scope.findUnboundPrefix(`${prefix}_`, 0);
      this.startElement(`${renamed}:${localPartOf(qualifiedName)}`, namespaceURI, renamed);
      return;
    }
    this.#closeStartTag();
    this.#startName = qualifiedName;
    this.#startPrefix = prefix;
    this.#startURI = namespaceURI;
    if (this.#namespaceNodePrefixes.length > 0) this.#namespaceNodePrefixes.length = 0;
    this.#startMark = scope.enterElement();
    this.#state = OPEN;
    scope.namespace(prefix, namespaceURI);
  }

  copyNamespaces(namespaces: readonly NamespaceBinding[]): void {
    const scope = this.#scope;
    const copied = this.#copiedNamespaces;
    // Most copies have the namespaces of the copy around them, in scope already unless the name has just hidden one
    // or an open element keeps its own from its children.
    const isInScope =
      namespaces === copied[scope.depth - 1] && scope.prefixes.length === this.#startMark && !scope.hasDetachedElements;
    if (!isInScope) {
      // The element's name has declared its own prefix.
      for (const { prefix, uri } of namespaces)
        if (prefix !== this.#startPrefix && prefix !== 'xml') scope.namespace(prefix, uri);
    }
    copied[scope.depth] = namespaces;
  }

  endElement(): void {
    this.#closeStartTag();
    this.emitEndElement();
    const scope = this.#scope;
    if (this.#copiedNamespaces.length > scope.depth) this.#copiedNamespaces[scope.depth] = undefined;
    scope.leave();
  }

  attribute(qualifiedName: string, namespaceURI: string, value: string): void {
    if (!this.#canAddAttributes()) this.#failMisplaced(`attribute ${qualifiedName}`);
    const name = namespaceURI === '' ? qualifiedName : this.#bindAttributeName(qualifiedName, namespaceURI);
    this.#addAttribute(name, namespaceURI, value);
    this.#state = OPEN;
  }

  /** Holds an attribute for the open start tag, in place of an earlier one of the same expanded name. */
  #addAttribute(qualifiedName: string, namespaceURI: string, value: string): void {
    const attributes = this.#attributes;
    const length = this.#attributesLength;
    if (length > 0) {
      const local = localPartOf(qualifiedName);
      for (let index = 0; index < length; index += ATTRIBUTE_STRIDE) {
        if (attributes[index + ATTRIBUTE_URI] !== namespaceURI || localPartOf(attributes[index] as string) !== local)
          continue;
        const replaced = attributes[index] as string;
        attributes[index] = qualifiedName;
        attributes[index + ATTRIBUTE_VALUE] = value;
        if (replaced !== qualifiedName) this.#unbindUnused(prefixOf(replaced));
        return;
      }
    }
    attributes[length] = qualifiedName;
    attributes[length + ATTRIBUTE_URI] = namespaceURI;
    attributes[length + ATTRIBUTE_VALUE] = value;
    this.#attributesLength = length + ATTRIBUTE_STRIDE;
  }

  /** Removes the open element's own binding of a prefix that no name and no namespace node of it uses any more. */
  #unbindUnused(prefix: string): void {
    if (!this.#hasNameWithPrefix(prefix) && this.#namespaceNodeURI(prefix) === undefined)
      this.#scope.unbind(prefix, this.#startMark);
  }

  /** A namespaced attribute's qualified name with a prefix bound to its namespace, declared if need be. */
  #bindAttributeName(qualifiedName: string, namespaceURI: string): string {
    if (namespaceURI === XML_NAMESPACE) return `xml:${localPartOf(qualifiedName)}`;
    // The xmlns prefix is never bound: a name given it takes another.
    const namePrefix = prefixOf(qualifiedName);
    const prefix = namePrefix === 'xmlns' ? '' : namePrefix;
    const scope = this.#scope;
    const boundURI = prefix === '' ? undefined : scope.lookup(prefix);
    // The name's own prefix serves when it is unbound, or bound to the namespace.
    if (prefix !== '' && (boundURI === undefined || boundURI === namespaceURI)) {
      scope.namespace(prefix, namespaceURI);
      return qualifiedName;
    }
    return `${scope.findOrDeclarePrefix(namespaceURI, prefix)}:${localPartOf(qualifiedName)}`;
  }

  namespace(prefix: string, namespaceURI: string): void {
    if (!this.#canAddAttributes()) this.#failMisplaced(`namespace node xmlns:${prefix}`);
    const scope = this.#scope;
    const inScopeURI = scope.lookup(prefix);
    if (inScopeURI !== namespaceURI) this.#rebind(prefix, namespaceURI, inScopeURI);
    scope.namespace(prefix, namespaceURI);
    this.#namespaceNodePrefixes.push(prefix);
    this.#state = OPEN;
  }

  /** Makes way for a namespace node binding a prefix that is in scope for another namespace, or none. */
  #rebind(prefix: string, namespaceURI: string, inScopeURI: string | undefined): void {
    // A namespace node's prefix stays bound to its namespace, so only another namespace node can conflict.
    this.#checkNamespace(prefix, namespaceURI, this.#namespaceNodeURI(prefix));
    const scope = this.#scope;
    const bindingIndex = scope.prefixes.indexOf(prefix, this.#startMark);
    // The names that use the prefix give it up for the namespace node. Where they use a binding made outside the
    // element, that is first made here, so that they can be given another prefix for it; a prefix they use is bound.
    if (bindingIndex !== -1) this.#reassignPrefix(prefix, bindingIndex, namespaceURI);
    else if (this.#hasNameWithPrefix(prefix))
      this.#reassignPrefix(prefix, scope.bind(prefix, inScopeURI as string), namespaceURI);
  }

  /**
   * Raises XTDE0440 for a default namespace on an element in no namespace, and XTDE0430 for a prefix
   * that a namespace node of the element, `boundURI`, binds to another namespace (XSLT §5.7.1).
   */
  #checkNamespace(prefix: string, namespaceURI: string, boundURI: string | undefined): void {
    if (prefix === '' && namespaceURI !== '' && this.#startURI === '')
      dynamicError('XTDE0440', 'An element in no namespace cannot have a default namespace');
    if (boundURI !== undefined && boundURI !== namespaceURI)
      dynamicError('XTDE0430', `The prefix ${prefix} is already bound to ${boundURI} on this element`);
  }

  /** The namespace a namespace node of the open element, added to it or copied with it, binds a prefix to, if one does. */
  #namespaceNodeURI(prefix: string): string | undefined {
    if (this.#namespaceNodePrefixes.includes(prefix)) return this.#scope.lookup(prefix);
    return this.#copiedNamespaces[this.#scope.depth]?.find((binding) => binding.prefix === prefix)?.uri;
  }

  /** Whether the open element's name, or a name of an attribute held for it, has a prefix. */
  #hasNameWithPrefix(prefix: string): boolean {
    if (this.#startPrefix === prefix) return true;
    if (prefix === '') return false;
    const attributes = this.#attributes;
    for (let index = 0; index < this.#attributesLength; index += ATTRIBUTE_STRIDE)
      if (prefixOf(attributes[index] as string) === prefix) return true;
    return false;
  }

  /**
   * Gives a prefix the open element's names use to a namespace node: the binding becomes the
   * node's, and the element's name and the attributes that had the prefix take a new one.
   */
  #reassignPrefix(prefix: string, bindingIndex: number, namespaceURI: string): void {
    const scope = this.#scope;
    const displaced = scope.uris[bindingIndex] as string;
    const renamed = scope.reassign(bindingIndex, namespaceURI);
    if (this.#startPrefix === prefix && this.#startURI === displaced) {
      this.#startName = `${renamed}:${localPartOf(this.#startName)}`;
      this.#startPrefix = renamed;
    }
    const attributes = this.#attributes;
    for (let index = 0; index < this.#attributesLength; index += ATTRIBUTE_STRIDE) {
      const name = attributes[index] as string;
      const isDisplaced = prefix !== '' && prefixOf(name) === prefix && attributes[index + ATTRIBUTE_URI] === displaced;
      if (isDisplaced) attributes[index] = `${renamed}:${localPartOf(name)}`;
    }
  }

  detachNamespaces(): void {
    this.#scope.detach();
  }

  /** Ends the open start tag, adding the attributes held for it; what follows comes after no atomic value. */
  #closeStartTag(): void {
    const wasOpen = isOpen(this.#state);
    this.#state = CLOSED;
    if (!wasOpen) return;
    const scope = this.#scope;
    if (scope.hasDetachedElements) scope.undeclareDetached(this.#startMark);
    this.emitStartElement(this.#startName, this.#startPrefix, this.#startURI);
    const { prefixes, uris } = scope;
    for (let index = this.#startMark; index < prefixes.length; index++)
      this.emitNamespace(prefixes[index] as string, uris[index] as string);
    const length = this.#attributesLength;
    if (length === 0) return;
    const attributes = this.#attributes;
    for (let index = 0; index < length; index += ATTRIBUTE_STRIDE) {
      const namespaceURI = attributes[index + ATTRIBUTE_URI] as string;
      this.emitAttribute(attributes[index] as string, namespaceURI, attributes[index + ATTRIBUTE_VALUE] as string);
    }
    this.#attributesLength = 0;
  }

  /** Writes text that is not empty, closing the start tag. */
  #writeText(value: string): void {
    this.#closeStartTag();
    this.emitText(value);
  }

  text(value: string): void {
    // A text node of no length is not kept, but values on either side of it are not adjacent.
    if (value === '') this.#state = stateWithoutAtomic(this.#state);
    else this.#writeText(value);
  }

  override rawText(value: string): void {
    if (value === '') return this.text(value);
    this.#closeStartTag();
    this.emitRawText(value);
  }

  /** Writes text to be written unescaped, as the output does with it. */
  protected abstract emitRawText(value: string): void;

  comment(content: string): void {
    this.#closeStartTag();
    this.emitComment(content);
  }

  processingInstruction(target: string, data: string): void {
    this.#closeStartTag();
    if (target === DISABLE_ESCAPING || target === ENABLE_ESCAPING) this.emitEscapingMarker(target, data);
    else this.emitProcessingInstruction(target, data);
  }

  /** Writes a JAXP marker, which turns escaping off or on for the text after it; a tree keeps it as a processing instruction. */
  protected emitEscapingMarker(target: string, data: string): void {
    this.emitProcessingInstruction(target, data);
  }

  append(value: XdmValue): void {
    for (let position = 0; position < value.length; position++) this.#appendItem(value.at(position) as XdmItem);
  }

  override checkAppend(value: XdmValue): void {
    this.#checkedNamespaces = undefined;
    this.#checkItems(value, this.#scope.isAtDocument ? CLOSED : this.#state);
  }

  /** Goes through a value as `append` would, raising what it would raise; gives the start tag's state after it. */
  #checkItems(value: XdmValue, stateBefore: StartTagState): StartTagState {
    let state = stateBefore;
    for (let position = 0; position < value.length; position++) {
      const item = value.at(position) as XdmItem;
      if (isArray(item)) for (const member of item.members) state = this.#checkItems(member, state);
      else if (isAtomicValue(item)) state = stateAfterAtomic(state, stringValueOf(item));
      else if (isNode(item)) state = this.#checkNode(item, state);
      else this.#failFunctionItem();
    }
    return state;
  }

  /** Checks a node as `append` would add it, given the start tag's state before it; gives the state after it. */
  #checkNode(node: XdmNode, state: StartTagState): StartTagState {
    if (node.kind === ATTRIBUTE || node.kind === NAMESPACE) {
      if (!isOpen(state)) this.#failTooLate(node);
      if (node.kind === NAMESPACE) this.#checkNamespaceNode(node);
      return OPEN;
    }
    return closesStartTag(node) ? CLOSED : stateWithoutAtomic(state);
  }

  /** Checks a namespace node as `append` would add it, after the namespace nodes checked before it. */
  #checkNamespaceNode(node: XdmNode): void {
    const { prefix, uri: namespaceURI } = node.binding as NamespaceBinding;
    this.#checkedNamespaces ??= new Map();
    this.#checkNamespace(prefix, namespaceURI, this.#checkedNamespaces.get(prefix) ?? this.#namespaceNodeURI(prefix));
    this.#checkedNamespaces.set(prefix, namespaceURI);
  }

  /** Raises the error for an attribute or namespace node that comes after the children of its element. */
  #failTooLate(node: XdmNode): never {
    const displayName =
      node.kind === ATTRIBUTE
        ? `attribute ${qualifiedName(node.tree.attributeName(node.index))}`
        : `namespace node xmlns:${(node.binding as NamespaceBinding).prefix}`;
    return this.#failMisplaced(displayName);
  }

  /** Whether what is written next is at the top of a final result, where sequence normalization refuses it (§2.3.6.1). */
  get #isAtResultTop(): boolean {
    return this.role >= FINAL && this.isAtTop;
  }

  /** Raises the error for an attribute or namespace node, described as such, that no element can take. */
  #failMisplaced(displayName: string): never {
    if (this.#isAtResultTop) return failPostProcessing('SENR0001', `The ${displayName} cannot be serialized`);
    if (this.#scope.isAtDocument)
      return dynamicError('XTDE0420', `The ${displayName} cannot be added to a document node`);
    return dynamicError('XTDE0410', `The ${displayName} cannot be added after the element's children`);
  }

  /** Raises the error for a function item, which no node holds. */
  #failFunctionItem(): never {
    const message = 'A function item cannot be added to the content of a node';
    return this.#isAtResultTop ? failPostProcessing('SENR0001', message) : dynamicError('XTDE0450', message);
  }

  appendCopies(value: XdmValue, options: CopyOptions): void {
    this.#copiesWithoutNamespaces = !options.copiesNamespaces;
    this.append(value);
    this.#copiesWithoutNamespaces = false;
  }

  /** Adds one item: an atomic value as text, a node as a copy, an array as its members. */
  #appendItem(item: XdmItem): void {
    if (isNode(item)) {
      // A node keeps the values on either side apart, even one that adds nothing.
      this.#state = stateWithoutAtomic(this.#state);
      this.#copy(item);
    } else if (isAtomicValue(item)) {
      // An empty string makes no text, so the start tag stays open; the space between two values is text.
      const state = this.#state;
      const text = stringValueOf(item);
      if (isAfterAtomic(state)) this.#writeText(' ');
      if (text !== '') this.#writeText(text);
      this.#state = stateAfterAtomic(state, text);
    } else if (isArray(item)) {
      for (const member of item.members) this.append(member);
    } else this.#failFunctionItem();
  }

  /** Adds a copy of a node. */
  #copy(node: XdmNode): void {
    const { tree, index } = node;
    if (node.kind === ATTRIBUTE) {
      const name = tree.attributeName(index);
      this.attribute(qualifiedName(name), name.namespaceURI, tree.attributeValue(index));
    } else if (node.kind === NAMESPACE) {
      const { prefix, uri } = node.binding as NamespaceBinding;
      this.namespace(prefix, uri);
    } else this.#copySubtree(tree, index);
  }

  /** Copies a node of a tree's node arrays with its subtree; a document gives its children, and the node itself takes every namespace in scope. */
  #copySubtree(tree: Tree, subtreeRoot: number): void {
    const { kinds } = tree;
    const unescaped = this.unescapedRanges?.get(tree);
    // A node that holds no others needs no walk.
    if (kinds[subtreeRoot] !== ELEMENT && kinds[subtreeRoot] !== DOCUMENT)
      return this.#copyLeaf(tree, subtreeRoot, unescaped);
    const walker = new TreeWalker(tree, subtreeRoot);
    while (walker.next()) {
      const { node } = walker;
      const kind = kinds[node];
      if (kind === ELEMENT) {
        if (walker.isEnd) this.endElement();
        else this.#copyElementStart(tree, node, node === subtreeRoot);
      } else if (kind !== DOCUMENT) this.#copyLeaf(tree, node, unescaped);
    }
  }

  /** Copies a text node, comment or processing instruction; text written with escaping disabled stays unescaped. */
  #copyLeaf(tree: Tree, node: number, unescaped: readonly number[] | undefined): void {
    const kind = tree.kinds[node];
    if (kind === COMMENT) this.comment(tree.stringValue(node));
    else if (kind === PROCESSING_INSTRUCTION)
      this.processingInstruction((tree.qName(node) as { localName: string }).localName, tree.stringValue(node));
    else if (unescaped === undefined) this.text(tree.stringValue(node));
    else this.#copyText(tree, node, unescaped);
  }

  /** Copies a text node, the parts of it written with escaping disabled as unescaped text. */
  #copyText(tree: Tree, node: number, ranges: readonly number[]): void {
    const start = tree.textOffsets[node] as number;
    const end = tree.textOffsets[tree.end(node)] as number;
    let writtenTo = start;
    for (let index = 0; index < ranges.length;) {
      const rangeStart = Math.max(ranges[index++] as number, start);
      const rangeEnd = Math.min(ranges[index++] as number, end);
      if (rangeStart >= rangeEnd) continue;
      if (writtenTo < rangeStart) this.text(tree.text.slice(writtenTo, rangeStart));
      this.rawText(tree.text.slice(rangeStart, rangeEnd));
      writtenTo = rangeEnd;
    }
    if (writtenTo < end) this.text(tree.text.slice(writtenTo, end));
  }

  /** Starts a copy of an element: its name, namespaces and attributes. */
  #copyElementStart(tree: Tree, element: number, isSubtreeRoot: boolean): void {
    const code = tree.nameCodes[element] as number;
    const name = tree.names.qName(code);
    this.startElement(tree.names.qualifiedName(code), name.namespaceURI, name.prefix);
    const scope = this.#scope;
    if (this.#copiesWithoutNamespaces) {
      // Only the namespaces of the names are declared, as each name is written, and none passes to the children.
      this.detachNamespaces();
    } else if (isSubtreeRoot) this.copyNamespaces(inScopeNamespaces(tree, element));
    else copyDeclarations(tree, element, scope);
    const limit = tree.attributeLimit(element);
    for (let attribute = tree.firstAttribute(element); attribute < limit; attribute++) {
      const attributeCode = tree.attributeNames[attribute] as number;
      const attributeName = tree.names.qName(attributeCode);
      const uri = attributeName.namespaceURI;
      if (uri !== '') scope.namespace(attributeName.prefix, uri);
      this.#addAttribute(tree.names.qualifiedName(attributeCode), uri, tree.attributeValues[attribute] as string);
    }
  }
}

/** Whether a copy of a node ends the start tag it is added after: not text of no length, nor a document with no children. */
function closesStartTag(node: XdmNode): boolean {
  if (node.kind === TEXT) return node.stringValue !== '';
  return node.kind !== DOCUMENT || node.children().length > 0;
}
