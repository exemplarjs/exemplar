import { type NamespaceBinding, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { countAllowed } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory } from '@exemplarjs/xml/internal';
import {
  testsKindOnly,
  describeCount,
  describeItem,
  describeNodeKind,
  type ItemMatcher,
  type SequenceTypeMatcher,
  typeMismatchMessage,
} from '@exemplarjs/xpath/internal';
import { XsltException } from '@/errors';
import { type CopyOptions, Output, OutputRole } from '@/runtime/output/output';

const { ATTRIBUTE, COMMENT, DOCUMENT, ELEMENT, NAMESPACE, PROCESSING_INSTRUCTION, TEXT } = NodeKind;
const { TEMPORARY } = OutputRole;

/** The node kinds content takes as it would take copies of them, raising no error of its own. */
const CHECKED_KINDS: ReadonlySet<NodeKind | undefined> = new Set([COMMENT, ELEMENT, PROCESSING_INSTRUCTION, TEXT]);

/** A declared type that asks for one node kind alone, which items are checked against as they are written. */
export class ResultCheck {
  readonly type: SequenceTypeMatcher;
  readonly itemType: ItemMatcher;
  readonly kind: NodeKind;
  readonly #describeRole: () => string;
  readonly #code: string;
  readonly #location: Location | undefined;

  constructor(
    type: SequenceTypeMatcher,
    itemType: ItemMatcher,
    kind: NodeKind,
    describeRole: () => string,
    code: string,
    location: Location | undefined
  ) {
    this.type = type;
    this.itemType = itemType;
    this.kind = kind;
    this.#describeRole = describeRole;
    this.#code = code;
    this.#location = location;
  }

  /** Raises the declaration's type error for what arrived, as `actual` describes it, located at its `as` attribute. */
  fail(actual: string): never {
    const message = typeMismatchMessage(this.#describeRole, this.type, actual);
    throw ErrorFactory.create(XsltException, this.#code, message, this.#location, 'as');
  }
}

/** The check of a declared type that asks for one node kind alone, as content takes it; undefined for any other type. */
export function resultCheckOf(
  type: SequenceTypeMatcher,
  describeRole: () => string,
  code: string,
  location: Location | undefined
): ResultCheck | undefined {
  const { itemType } = type;
  const { shape } = itemType;
  if (shape.kind !== 'node' || !testsKindOnly(shape) || !CHECKED_KINDS.has(shape.nodeKind)) return undefined;
  return new ResultCheck(type, itemType, shape.nodeKind as NodeKind, describeRole, code, location);
}

/**
 * The boundary of a value written straight into another output as it is made: passes every event on, checks the items
 * at its top against a declared type, raising the type error for one of another kind before it is passed on, and
 * writes unescaped text as plain text where the value is made in temporary output.
 */
export class CheckedOutput extends Output {
  /** A value written here is waited for at once, so loops writing it never yield. */
  override mayYield = false;
  readonly #inner: Output;
  readonly #check: ResultCheck;
  #depth = 0;
  #count = 0;

  /** An output writing to `inner`, temporary where the value is made in temporary output, its top checked by `check`. */
  constructor(inner: Output, isTemporary: boolean, check: ResultCheck) {
    // A check nested below another's top passes its events past that one, which only counts at its top.
    const target = inner instanceof CheckedOutput && inner.#depth > 0 ? inner.#inner : inner;
    super(target.names, isTemporary ? TEMPORARY : target.role, target.unescapedRanges);
    this.#inner = target;
    this.#check = check;
  }

  /** Raises the type error unless as many items were written at the top as the type allows. */
  finish(): void {
    if (!countAllowed(this.#count, this.#check.type.occurrence)) this.#check.fail(describeCount(this.#count));
  }

  /** Checks a node made at the top against the type, and counts it. */
  #checkNode(kind: NodeKind): void {
    if (kind !== this.#check.kind) this.#check.fail(describeNodeKind(kind));
    this.#count++;
  }

  /** Checks the items of a value added at the top against the type, and counts them. */
  #checkItems(value: XdmValue): void {
    const { itemType } = this.#check;
    for (let position = 0; position < value.length; position++) {
      const item = value.at(position) as XdmItem;
      if (!itemType.matches(item)) this.#check.fail(describeItem(item));
    }
    this.#count += value.length;
  }

  startDocument(): void {
    if (this.#depth++ === 0) this.#checkNode(DOCUMENT);
    this.#inner.startDocument();
  }

  endDocument(): void {
    this.#depth--;
    this.#inner.endDocument();
  }

  startElement(qualifiedName: string, namespaceURI: string): void {
    if (this.#depth++ === 0) this.#checkNode(ELEMENT);
    this.#inner.startElement(qualifiedName, namespaceURI);
  }

  copyNamespaces(namespaces: readonly NamespaceBinding[]): void {
    this.#inner.copyNamespaces(namespaces);
  }

  endElement(): void {
    this.#depth--;
    this.#inner.endElement();
  }

  attribute(qualifiedName: string, namespaceURI: string, value: string): void {
    if (this.#depth === 0) this.#checkNode(ATTRIBUTE);
    this.#inner.attribute(qualifiedName, namespaceURI, value);
  }

  namespace(prefix: string, namespaceURI: string): void {
    if (this.#depth === 0) this.#checkNode(NAMESPACE);
    this.#inner.namespace(prefix, namespaceURI);
  }

  text(value: string): void {
    if (this.#depth === 0) this.#checkNode(TEXT);
    this.#inner.text(value);
  }

  override rawText(value: string): void {
    if (this.#depth === 0) this.#checkNode(TEXT);
    if (this.role === TEMPORARY) this.#inner.text(value);
    else this.#inner.rawText(value);
  }

  comment(content: string): void {
    if (this.#depth === 0) this.#checkNode(COMMENT);
    this.#inner.comment(content);
  }

  processingInstruction(target: string, data: string): void {
    if (this.#depth === 0) this.#checkNode(PROCESSING_INSTRUCTION);
    this.#inner.processingInstruction(target, data);
  }

  append(value: XdmValue): void {
    if (this.#depth === 0) this.#checkItems(value);
    this.#inner.append(value);
  }

  get hasContent(): boolean {
    return this.#inner.hasContent;
  }

  override checkAppend(value: XdmValue): void {
    this.#inner.checkAppend(value);
  }

  override setCopiedBaseURI(node: XdmNode): void {
    this.#inner.setCopiedBaseURI(node);
  }

  override copyUnparsedEntities(document: XdmNode): void {
    this.#inner.copyUnparsedEntities(document);
  }

  detachNamespaces(): void {
    this.#inner.detachNamespaces();
  }

  appendCopies(value: XdmValue, options: CopyOptions): void {
    if (this.#depth === 0) this.#checkItems(value);
    this.#inner.appendCopies(value, options);
  }
}
