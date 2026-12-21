import { type Expression, sequenceTypeOf } from '@exemplarjs/xpath/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor } from '@/compile/sequence-constructors';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { AnalyzeStringInstruction, RegexReader } from '@/instructions/strings/analyze-string-instruction';
import { ConvertedValue } from '@/runtime/expressions/expressions';

/** The type of what `xsl:analyze-string` selects. */
const INPUT_TYPE = sequenceTypeOf('xs:string?');

/** What translates the regular expression of `xsl:analyze-string`; it holds nothing. */
const REGEX_READER = new RegexReader();

/** `xsl:analyze-string`: the input split by a regular expression, with a constructor for the matches and one for the rest. */
export function compileAnalyzeString(compiler: ElementCompiler): Instruction {
  const unconvertedSelect = compiler.compileRequiredExpression();
  // The input is a string or nothing: a number, say, is a type error.
  const select: Expression = new ConvertedValue(unconvertedSelect, INPUT_TYPE, 'The select attribute');
  const regex = compiler.compileRequiredValueTemplate('regex');
  const flags = compiler.compileValueTemplate('flags');
  const [matchingCompiler] = compiler.xsltChildCompilers('matching-substring');
  const [nonMatchingCompiler] = compiler.xsltChildCompilers('non-matching-substring');
  if (matchingCompiler === undefined && nonMatchingCompiler === undefined)
    compiler.fail('XTSE1130', 'xsl:analyze-string needs a matching-substring or a non-matching-substring');
  // The two constructors see the captured substrings of the part they run for.
  const matching = matchingCompiler === undefined ? NO_OP : compileConstructor(matchingCompiler);
  const nonMatching = nonMatchingCompiler === undefined ? NO_OP : compileConstructor(nonMatchingCompiler);
  // A constant regex and flags are translated now, raising their errors while compiling.
  const translated = compiler.attributeValueOf(REGEX_READER, regex, flags);
  return new AnalyzeStringInstruction(compiler.location, select, translated, matching, nonMatching);
}
