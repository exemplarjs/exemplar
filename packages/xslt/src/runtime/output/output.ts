import {
  type NamespaceBinding,
  type NameTable,
  NodeKind,
  type Tree,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';

/** How `xsl:copy-of` copies. */
export interface CopyOptions {
  /** Whether it copies the namespaces the names do not need too. */
  readonly copiesNamespaces: boolean;
  /** Whether a copy at the top keeps the accumulator values of the node it is of. */
  readonly copiesAccumulators: boolean;
}

/** A copy as `xsl:copy-of` makes one by default: with its namespaces, and without accumulator values. */
export const DEFAULT_COPY_OPTIONS: CopyOptions = { copiesNamespaces: true, copiesAccumulators: false };

/** What an output is for, which decides what it does with text written unescaped and what its top may hold; `FINAL` and after are final results. */
export const OutputRole = {
  /** A temporary tree or sequence, such as a variable's value or a function's result: text written unescaped is plain text. */
  TEMPORARY: 0,
  /** Items that may reach a final result: text written unescaped is kept in the run's record of it. */
  STAGED: 1,
  /** A final result kept as it is made: as `STAGED`, and what its top cannot hold is a serialization error. */
  FINAL: 2,
  /** A final result serialized as it is made: text written unescaped is written so, or marked to be, not kept. */
  SERIALIZED: 3,
} as const;

export type OutputRole = (typeof OutputRole)[keyof typeof OutputRole];

/** The roles a sequence may have, which its trees take: none is a final result's until its items reach one. */
export type SequenceRole = typeof OutputRole.TEMPORARY | typeof OutputRole.STAGED;

const { DOCUMENT } = NodeKind;
const { TEMPORARY } = OutputRole;

/**
 * Where instructions send what they construct: elements, attributes and text as events, and the
 * items of sequences. A `TreeOutput` builds them into the content of a node; a `SequenceOutput`
 * keeps them as the items of a value. Its role, given when it is made, says what it does with text
 * written unescaped.
 */
export abstract class Output {
  /** The names of the trees being built. */
  readonly names: NameTable;
  readonly role: OutputRole;
  /** Whether loops writing here may let the event loop run: only for a final result of a run that waits for it. */
  mayYield = false;
  /** Where the run notes the text its trees hold that was written with escaping disabled; none for temporary output. */
  readonly unescapedRanges: UnescapedRanges | undefined;

  /** An output with names, a role, and the run's record of text written unescaped, which temporary output does not keep. */
  constructor(names: NameTable, role: OutputRole, unescapedRanges: UnescapedRanges | undefined) {
    this.names = names;
    this.role = role;
    this.unescapedRanges = role === TEMPORARY ? undefined : unescapedRanges;
  }

  /** Starts a document node. */
  abstract startDocument(): void;
  /** Ends the document node started last. */
  abstract endDocument(): void;
  /** Starts an element by its qualified name and namespace URI. */
  abstract startElement(qualifiedName: string, namespaceURI: string): void;
  /** Adds the namespaces of the element that the one just started is a copy of. */
  abstract copyNamespaces(namespaces: readonly NamespaceBinding[]): void;
  /** Ends the element started last. */
  abstract endElement(): void;
  /** Adds an attribute: to the element just started, or as an item where there is none. */
  abstract attribute(qualifiedName: string, namespaceURI: string, value: string): void;
  /** Adds a namespace node: to the element just started, or as an item where there is none. */
  abstract namespace(prefix: string, namespaceURI: string): void;
  /** Adds a text node; one of no length makes none within content. */
  abstract text(value: string): void;
  /** Text to be written unescaped, as `disable-output-escaping` asks; plain text wherever that is ignored, as in a temporary tree. */
  abstract rawText(value: string): void;
  /** Adds a comment. */
  abstract comment(content: string): void;
  /** Adds a processing instruction. */
  abstract processingInstruction(target: string, data: string): void;
  /** Adds the items of a value, as `xsl:sequence` gives them. */
  abstract append(value: XdmValue): void;
  /** Whether anything written to it shows, as a second principal result would be written after it. */
  abstract get hasContent(): boolean;
  /** Raises now, with nothing added, the error `append` would raise for an attribute or namespace that comes too late, or a function item. */
  abstract checkAppend(value: XdmValue): void;
  /** Says that the element or document started next is a copy of a node, whose base URI it has when it is the root of a tree of its own. */
  setCopiedBaseURI(_node: XdmNode): void {
    // Only a node at the top of a sequence is the root of a tree of its own.
  }

  /** Gives the document being written the unparsed entities of a document it is a copy of; nothing where no tree is built. */
  copyUnparsedEntities(_document: XdmNode): void {
    // Only a tree keeps unparsed entities.
  }
  /** Says that the children of the element just started do not inherit its namespaces, as `inherit-namespaces="no"` asks. */
  abstract detachNamespaces(): void;
  /**
   * Adds the items of a value, each node as a copy of it even where nodes are kept as they are, as
   * `xsl:copy-of` does.
   */
  abstract appendCopies(value: XdmValue, options: CopyOptions): void;

  /** Starts a copy of a document, with its unparsed entities, or of an element, with its namespaces unless they are left behind. */
  startCopy(node: XdmNode, copiesNamespaces = true): void {
    this.setCopiedBaseURI(node);
    if (node.kind === DOCUMENT) {
      this.startDocument();
      this.copyUnparsedEntities(node);
      return;
    }
    this.startElement(String(node.nodeName), node.namespaceURI);
    if (copiesNamespaces) this.copyNamespaces(node.inScopeNamespaces());
  }
}

/** The text written with escaping disabled in the trees a run keeps it for: start and end offsets in each tree's `text`, in pairs. */
export type UnescapedRanges = WeakMap<Tree, readonly number[]>;
