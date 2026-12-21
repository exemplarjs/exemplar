import type { Location } from '@exemplarjs/xml';
import type { Output } from '@/runtime/output/output';
import { type SimpleContent, SimpleContentInstruction } from './simple-content-instruction.ts';

/**
 * Text of a sequence constructor, or `xsl:text`: constant text, or a text value template's, waited for where it must
 * be; written unescaped when `disable-output-escaping` says yes.
 */
export class TextInstruction extends SimpleContentInstruction {
  readonly disablesOutputEscaping: boolean;

  constructor(location: Location | undefined, content: SimpleContent, disablesOutputEscaping: boolean) {
    super(location, content);
    this.disablesOutputEscaping = disablesOutputEscaping;
  }

  /** Writes text as a text node, unescaped when the instruction says so. */
  write(out: Output, text: string): void {
    if (this.disablesOutputEscaping) out.rawText(text);
    else out.text(text);
  }
}
