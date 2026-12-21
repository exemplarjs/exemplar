import { type StreamWriter, StringSink } from '@exemplarjs/writer';
import { NameTable } from '@exemplarjs/xdm';
import { localPartOf, prefixOf } from '@exemplarjs/xml/internal';
import { DISABLE_ESCAPING, serializationParameters, writerFor } from '@exemplarjs/xpath/internal';
import { ContentOutput } from '@/runtime/output/content-output';
import { OutputRole, type UnescapedRanges } from '@/runtime/output/output';

/**
 * Writes what instructions construct straight to a stream writer, so that a result that is only
 * to be serialized is never built as a tree.
 */
export class WriterOutput extends ContentOutput {
  readonly #writer: StreamWriter;
  /** Whether a JAXP marker has turned escaping off for the text written after it. */
  #isEscapingDisabled = false;

  /**
   * An instance held for the life of the process. Without one, V8 forgets this class's layout between runs,
   * and the code it rebuilds afterwards can stay slower for good.
   */
  // eslint-disable-next-line no-unused-private-class-members -- holding the instance is its purpose
  static readonly #retained = new WriterOutput(
    new NameTable(),
    writerFor(serializationParameters(undefined), new StringSink()),
    new WeakMap()
  );

  /** An output that writes a final result as it is made, copying text that `unescapedRanges` records as written unescaped. */
  constructor(names: NameTable, writer: StreamWriter, unescapedRanges: UnescapedRanges) {
    super(names, OutputRole.SERIALIZED, unescapedRanges);
    this.#writer = writer;
  }

  protected emitStartElement(qualifiedName: string, prefix: string, namespaceURI: string): void {
    this.#writer.writeStartElement(prefix, prefix === '' ? qualifiedName : localPartOf(qualifiedName), namespaceURI);
  }

  protected emitEndElement(): void {
    this.#writer.writeEndElement();
  }

  protected emitNamespace(prefix: string, namespaceURI: string): void {
    if (prefix === '') this.#writer.writeDefaultNamespace(namespaceURI);
    // XML 1.0 cannot undeclare a prefix, so one that is not inherited is left in scope.
    else if (namespaceURI !== '') this.#writer.writeNamespace(prefix, namespaceURI);
  }

  protected emitAttribute(qualifiedName: string, namespaceURI: string, value: string): void {
    if (namespaceURI === '') this.#writer.writeAttribute(qualifiedName, value);
    else this.#writer.writeAttribute(prefixOf(qualifiedName), localPartOf(qualifiedName), namespaceURI, value);
  }

  protected emitText(value: string): void {
    if (this.#isEscapingDisabled) this.#writer.writeRaw(value);
    else this.#writer.writeCharacters(value);
  }

  protected override emitRawText(value: string): void {
    this.#writer.writeRaw(value);
  }

  protected emitComment(content: string): void {
    this.#writer.writeComment(content);
  }

  protected emitProcessingInstruction(target: string, data: string): void {
    this.#writer.writeProcessingInstruction(target, data);
  }

  /** Turns escaping off or on for the text after a JAXP marker, as a serialized tree does. */
  protected override emitEscapingMarker(target: string): void {
    this.#isEscapingDisabled = target === DISABLE_ESCAPING;
  }
}
