import { NameTable } from '@exemplarjs/xdm';
import { localPartOf, prefixOf } from '@exemplarjs/xml/internal';
import { DISABLE_ESCAPING, MarkupWriter, serializationParameters } from '@exemplarjs/xpath/internal';
import { ContentOutput } from '@/runtime/output/content-output';
import { OutputRole, type UnescapedRanges } from '@/runtime/output/output';

/** Arguments to `setEscapingDisabled`. */
const ESCAPING_OFF = true;
const ESCAPING_ON = false;

/**
 * Writes what instructions construct straight to a markup writer, so that a result serialized by
 * the HTML or XHTML method is never built as a tree. Text written unescaped, and the markers that
 * turn escaping off and on, reach the writer as they would from a serialized tree.
 */
export class MarkupOutput extends ContentOutput {
  readonly #writer: MarkupWriter;

  /**
   * An instance held for the life of the process. Without one, V8 forgets this class's layout between runs,
   * and the code it rebuilds afterwards can stay slower for good.
   */
  // eslint-disable-next-line no-unused-private-class-members -- holding the instance is its purpose
  static readonly #retained = new MarkupOutput(
    new NameTable(),
    new MarkupWriter(serializationParameters(undefined), 'html'),
    new WeakMap()
  );

  /** An output that writes a final result as it is made, copying text that `unescapedRanges` records as written unescaped. */
  constructor(names: NameTable, writer: MarkupWriter, unescapedRanges: UnescapedRanges) {
    super(names, OutputRole.SERIALIZED, unescapedRanges);
    this.#writer = writer;
  }

  protected emitStartElement(qualifiedName: string, prefix: string, namespaceURI: string): void {
    this.#writer.startElement(prefix, prefix === '' ? qualifiedName : localPartOf(qualifiedName), namespaceURI);
  }

  protected emitEndElement(): void {
    this.#writer.endElement();
  }

  protected emitNamespace(prefix: string, namespaceURI: string): void {
    this.#writer.namespace(prefix, namespaceURI);
  }

  protected emitAttribute(qualifiedName: string, namespaceURI: string, value: string): void {
    const prefix = prefixOf(qualifiedName);
    this.#writer.attribute(prefix, prefix === '' ? qualifiedName : localPartOf(qualifiedName), namespaceURI, value);
  }

  protected emitText(value: string): void {
    this.#writer.text(value);
  }

  protected override emitRawText(value: string): void {
    const writer = this.#writer;
    writer.setEscapingDisabled(ESCAPING_OFF);
    writer.text(value);
    writer.setEscapingDisabled(ESCAPING_ON);
  }

  protected emitComment(content: string): void {
    this.#writer.comment(content);
  }

  protected emitProcessingInstruction(target: string, data: string): void {
    this.#writer.processingInstruction(target, data);
  }

  /** Turns escaping off or on for the text after a JAXP marker, as a serialized tree does. */
  protected override emitEscapingMarker(target: string): void {
    this.#writer.setEscapingDisabled(target === DISABLE_ESCAPING);
  }
}
