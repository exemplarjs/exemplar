import { after, type Awaitable, type DynamicContext } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { BodyInstruction, runInstruction } from '../instruction.ts';

/** `xsl:document`: a document node with the content its body makes. */
export class DocumentInstruction extends BodyInstruction {
  run(context: DynamicContext, out: Output): Awaitable<void> {
    out.startDocument();
    return after(runInstruction(this.body, context, out), () => out.endDocument());
  }
}
