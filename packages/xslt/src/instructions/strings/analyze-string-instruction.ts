import { XdmAtomicValue, type XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory, RegexError, type TranslatedRegex, translateRegex } from '@exemplarjs/xml/internal';
import type { Awaitable, DynamicContext, Expression } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { AttributeReader, type AttributeValue } from '@/runtime/expressions/attribute-values';
import { textOf } from '@/runtime/expressions/value-templates';
import type { Output } from '@/runtime/output/output';
import { callOf } from '@/runtime/templates/template-call';
import { forEachTickedIndex } from '@/runtime/transform/transform';
import { type Instruction, runInstruction, SelectInstruction } from '../instruction.ts';

/** One piece of the input: a match with its captured groups, the whole match first, or the text between matches. */
interface Segment {
  readonly text: string;
  readonly groups: readonly string[] | undefined;
}

/** The input split into the substrings the expression matches and those between them. */
function segmentsOf(input: string, regex: TranslatedRegex): Segment[] {
  const segments: Segment[] = [];
  let end = 0;
  for (const match of input.matchAll(regex.global)) {
    if (match.index > end) segments.push({ text: input.slice(end, match.index), groups: undefined });
    segments.push({ text: match[0], groups: match.map((group) => group ?? '') });
    end = match.index + match[0].length;
  }
  if (end < input.length) segments.push({ text: input.slice(end), groups: undefined });
  return segments;
}

/** What translates the regular expression of `xsl:analyze-string`: XTDE1140 for a bad `regex`, XTDE1145 for bad `flags`. */
export class RegexReader extends AttributeReader<TranslatedRegex> {
  read(regex: string, flags: string | undefined): TranslatedRegex {
    try {
      return translateRegex(regex, flags ?? '', 'xpath');
    } catch (error) {
      const { kind, message } = ErrorFactory.expect(error, RegexError);
      return dynamicError(kind === 'invalid-flags' ? 'XTDE1145' : 'XTDE1140', message, undefined, error);
    }
  }
}

/**
 * `xsl:analyze-string`: the input split by a regular expression, with one body for the matches and one for the rest;
 * each body sees the captured substrings of the part it runs for.
 */
export class AnalyzeStringInstruction extends SelectInstruction {
  /** Its regular expression, translated once when constant. */
  readonly regex: AttributeValue<TranslatedRegex>;
  readonly matching: Instruction;
  readonly nonMatching: Instruction;

  constructor(
    location: Location | undefined,
    select: Expression,
    regex: AttributeValue<TranslatedRegex>,
    matching: Instruction,
    nonMatching: Instruction
  ) {
    super(location, select);
    this.regex = regex;
    this.matching = matching;
    this.nonMatching = nonMatching;
  }

  consume(value: XdmValue, context: DynamicContext, out: Output): Awaitable<void> {
    const regex = this.regex.valueOf(context);
    const segments = segmentsOf(textOf(value, ' '), regex);
    const size = segments.length;
    const call = callOf(context);
    // Each segment runs its body in turn, in a call whose captured substrings are the segment's.
    return forEachTickedIndex(size, out, call.transform, (index) => {
      const { text, groups } = segments[index] as Segment;
      const focus = call
        .withRegexGroups(groups)
        .context(XdmAtomicValue.string(text), index + 1, size, context.variables);
      return runInstruction(groups === undefined ? this.nonMatching : this.matching, focus, out);
    });
  }
}
