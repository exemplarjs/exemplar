import { isNcName, trimLeadingWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { AttributeReader } from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import { NamedSimpleContentInstruction } from './simple-content-instruction.ts';

/** What reads the name of a processing instruction, trimmed: XTDE0890 for one that is no name, or is `xml` in any case. */
export class ProcessingInstructionNameReader extends AttributeReader<string> {
  read(text: string): string {
    const name = trimWhitespace(text);
    if (!isNcName(name) || name.toLowerCase() === 'xml')
      dynamicError('XTDE0890', `"${name}" is not the name of a processing instruction`);
    return name;
  }
}

/** `xsl:processing-instruction`: a processing instruction of the name it gives. */
export class ProcessingInstructionInstruction extends NamedSimpleContentInstruction<string> {
  write(out: Output, text: string, context: DynamicContext): void {
    out.processingInstruction(this.name.valueOf(context), trimLeadingWhitespace(text).replaceAll('?>', '? >'));
  }
}
