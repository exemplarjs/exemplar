import { IllegalStateError, InvalidArgumentError } from '@exemplarjs/xml';
import type { Location } from '@exemplarjs/xml';
import {
  declaredPrefixOf,
  ErrorFactory,
  isAllWhitespace,
  locationOf,
  NameCheck,
  prefixOf,
  type SAXAttributes,
  type SAXLocator,
  StructureCheck,
} from '@exemplarjs/xml/internal';
import { XdmNode } from '@/node/xdm-node';
import type { NamespaceBinding } from '@/tree/namespaces';
import { ROOT_NODE } from '@/tree/tree';
import type { TreeBuilder } from '@/tree/tree-builder';
import { flagsOf } from './cursor-loader.ts';
import { OpenEntities } from './open-entities.ts';

/** A binding in scope, with the depth of the element that made it. */
interface ScopedBinding extends NamespaceBinding {
  readonly depth: number;
}

/**
 * A SAX handler that builds an XDM tree from the events it is given, as
 * `XdmDocumentBuilder.createSAXHandler()` makes one. It ends a chain of SAX filters, so that what
 * they change is what the tree holds:
 *
 * ```ts
 * const handler = builder.createSAXHandler();
 * new SAXParser().parse(source, new RenamingFilter(handler));
 * handler.document.stringValue;
 * ```
 *
 * The events must be namespace-aware, as XDM's names are. They are checked as they come, as a
 * filter can get them wrong: elements balance with matching end tags, there is one root and no text
 * outside it, and names are well formed and agree with their parts. A prefix an element or
 * attribute uses without a mapping in scope is declared on it. Each `startDocument` starts a new
 * tree, so one handler can build one document after another.
 */
export class XdmBuildingHandler {
  readonly #newTree: () => TreeBuilder;
  /** Whether whitespace in element content makes text nodes. */
  readonly #keepIgnorableWhitespace: boolean;
  #tree: TreeBuilder | undefined;
  /** Where the events are, for the errors the checks throw. */
  readonly #locate = (): Location => locationOf(this.#locator);
  #structure = new StructureCheck(this.#locate);
  #nameCheck = new NameCheck(this.#locate);
  #locator: SAXLocator | undefined;
  #document: XdmNode | undefined;
  /** The prefix mappings for the next start tag. */
  readonly #pendingBindings: NamespaceBinding[] = [];
  /** The bindings in scope, innermost last. */
  readonly #bindings: ScopedBinding[] = [];
  /** Whether the events are inside the DTD, whose comments and processing instructions the tree leaves out. */
  #inDTD = false;
  #entities = new OpenEntities();

  /** A handler whose trees come from `newTree`, which the builder gives. @internal */
  constructor(newTree: () => TreeBuilder, keepIgnorableWhitespace: boolean) {
    this.#newTree = newTree;
    this.#keepIgnorableWhitespace = keepIgnorableWhitespace;
  }

  /** The document node of the tree built, once `endDocument` has been called. */
  get document(): XdmNode {
    if (this.#document === undefined) throw ErrorFactory.create(IllegalStateError, 'The document is not finished yet');
    return this.#document;
  }

  setDocumentLocator(locator: SAXLocator): void {
    this.#locator = locator;
  }

  startDocument(): void {
    const tree = this.#newTree();
    tree.startDocument(this.#locator?.systemId ?? null);
    this.#tree = tree;
    this.#document = undefined;
    this.#structure = new StructureCheck(this.#locate);
    this.#pendingBindings.length = 0;
    this.#bindings.length = 0;
    this.#inDTD = false;
    this.#entities = new OpenEntities();
  }

  endDocument(): void {
    this.#structure.endDocument();
    // A new check, as this one holds names sliced from the document just read.
    this.#nameCheck = new NameCheck(this.#locate);
    const tree = this.#requireTree();
    tree.endDocument();
    this.#document = XdmNode.of(tree.finish(), ROOT_NODE);
  }

  startPrefixMapping(prefix: string, uri: string): void {
    this.#pendingBindings.push({ prefix, uri });
  }

  startElement(uri: string, localName: string, qName: string, attributes: SAXAttributes): void {
    const tree = this.#requireTree();
    if (localName === '' && qName !== '') {
      throw ErrorFactory.create(InvalidArgumentError, 'XdmBuildingHandler needs namespace-aware events');
    }
    this.#structure.startElement(qName);
    const prefix = prefixOf(qName);
    this.#nameCheck.checkQName('element', qName, localName, prefix, uri);
    const names = tree.names;
    const parent = tree.current;
    const element = tree.startElement(names.code(qName, names.namespace(uri)));
    this.#declarePendingBindings(tree);
    this.#declareIfUnbound(tree, prefix, uri);
    for (let i = 0; i < attributes.length; i++) {
      const name = attributes.qName(i);
      // Declarations reported as attributes are in the mappings already.
      if (declaredPrefixOf(name) !== undefined) continue;
      const attributeURI = attributes.uri(i);
      const attributePrefix = prefixOf(name);
      this.#nameCheck.checkQName('attribute', name, attributes.localName(i), attributePrefix, attributeURI);
      if (attributePrefix !== '') this.#declareIfUnbound(tree, attributePrefix, attributeURI);
      tree.attribute(names.code(name, names.namespace(attributeURI)), attributes.value(i), flagsOf(attributes.type(i)));
    }
    if (this.#entities.atTopOfExternal(parent)) this.#setEntityBase(tree, element);
  }

  endElement(_uri: string, _localName: string, qName: string): void {
    const depth = this.#structure.depth;
    this.#structure.endElement(qName);
    this.#requireTree().endElement();
    while (this.#bindings.at(-1)?.depth === depth) this.#bindings.pop();
  }

  characters(text: string): void {
    if (this.#structure.depth === 0) this.#structure.textOutsideRoot(isAllWhitespace(text));
    else this.#requireTree().text(text);
  }

  /** Whitespace in element content, which makes a text node only if the builder keeps it. */
  ignorableWhitespace(text: string): void {
    if (this.#keepIgnorableWhitespace && this.#structure.depth > 0) this.#requireTree().text(text);
  }

  comment(text: string): void {
    if (!this.#inDTD) this.#requireTree().comment(text);
  }

  processingInstruction(target: string, data: string): void {
    if (this.#inDTD) return;
    const tree = this.#requireTree();
    const parent = tree.current;
    const instruction = tree.processingInstruction(tree.names.code(target, ''), data);
    if (this.#entities.atTopOfExternal(parent)) this.#setEntityBase(tree, instruction);
  }

  startDTD(): void {
    this.#inDTD = true;
  }

  endDTD(): void {
    this.#inDTD = false;
  }

  externalEntityDecl(name: string): void {
    this.#entities.declareExternal(name);
  }

  unparsedEntityDecl(name: string, publicId: string | undefined, systemId: string): void {
    this.#requireTree().addUnparsedEntity(name, { systemId, publicId: publicId ?? '' });
  }

  startEntity(name: string): void {
    if (!this.#inDTD) this.#entities.start(name, this.#requireTree().current);
  }

  endEntity(): void {
    if (!this.#inDTD) this.#entities.end();
  }

  /** The tree being built; events before `startDocument` are refused. */
  #requireTree(): TreeBuilder {
    if (this.#tree === undefined) throw ErrorFactory.create(IllegalStateError, 'startDocument must come first');
    return this.#tree;
  }

  /** Declares the pending prefix mappings on the element just started. */
  #declarePendingBindings(tree: TreeBuilder): void {
    const pending = this.#pendingBindings;
    if (pending.length === 0) return;
    for (const { prefix, uri } of pending) this.#declare(tree, prefix, uri);
    pending.length = 0;
  }

  /** Declares a prefix on the element just started, unless it is bound to the URI already. */
  #declareIfUnbound(tree: TreeBuilder, prefix: string, uri: string): void {
    if (prefix !== 'xml' && this.#boundURI(prefix) !== uri) this.#declare(tree, prefix, uri);
  }

  /** Declares a prefix on the element just started, and brings it into scope. */
  #declare(tree: TreeBuilder, prefix: string, uri: string): void {
    tree.namespace(prefix, uri);
    this.#bindings.push({ prefix, uri, depth: this.#structure.depth });
  }

  /** The URI a prefix is bound to in scope; `''` when it is not bound. */
  #boundURI(prefix: string): string {
    for (let i = this.#bindings.length - 1; i >= 0; i--) {
      const binding = this.#bindings[i] as ScopedBinding;
      if (binding.prefix === prefix) return binding.uri;
    }
    return '';
  }

  /** Gives a node at the top of an external entity the entity's URI. */
  #setEntityBase(tree: TreeBuilder, node: number): void {
    const systemId = this.#locator?.systemId;
    if (systemId !== undefined) tree.setBaseURI(node, systemId);
  }
}
