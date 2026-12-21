import type { XdmNode } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { Awaitable, DynamicContext } from '@exemplarjs/xpath/internal';
import type { SourceDocumentReader } from '@/runtime/documents/documents';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, type Instruction, runInstruction } from '../instruction.ts';

/** `xsl:source-document`: its body run with the document a URI names as the focus; the document is read as a tree. */
export class SourceDocumentInstruction extends BodyInstruction {
  readonly href: ValueTemplate;
  readonly reader: SourceDocumentReader;

  constructor(location: Location | undefined, href: ValueTemplate, reader: SourceDocumentReader, body: Instruction) {
    super(location, body);
    this.href = href;
    this.reader = reader;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const document = this.reader.read(this.href.evaluateAsString(context), context);
    if (document instanceof Promise) return document.then((loaded) => this.runWithDocument(loaded, context, out));
    return this.runWithDocument(document, context, out);
  }

  /** Runs the body with the document as the focus. */
  runWithDocument(document: XdmNode, context: DynamicContext, out: Output): Awaitable<void> {
    return runInstruction(this.body, context.withFocus(document, 1, 1), out);
  }
}
