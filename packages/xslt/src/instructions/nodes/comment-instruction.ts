import type { Output } from '@/runtime/output/output';
import { SimpleContentInstruction } from './simple-content-instruction.ts';

/** Text a comment can hold: a space put between two hyphens in a row, and after a hyphen at the end (XSLT §11.8). */
function toCommentText(text: string): string {
  if (!text.includes('--') && !text.endsWith('-')) return text;
  const spaced = text.replaceAll(/-(?=-)/gv, '- ');
  return spaced.endsWith('-') ? `${spaced} ` : spaced;
}

/** `xsl:comment`. */
export class CommentInstruction extends SimpleContentInstruction {
  write(out: Output, text: string): void {
    out.comment(toCommentText(text));
  }
}
