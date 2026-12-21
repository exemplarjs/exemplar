import { isIntegerLexical } from '@exemplarjs/xdm/internal';
import { splitWhitespace } from '@exemplarjs/xml/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { SYNCHRONOUS_CODE } from '@/compile/frame';
import { compilePattern } from '@/compile/patterns';
import type { Instruction } from '@/instructions/instruction';
import { NodeCounter, type NumberLevel } from '@/instructions/strings/node-counter';
import {
  NumberFormatReader,
  NumberFormatter,
  NumberInstruction,
  StartAtReader,
} from '@/instructions/strings/number-instruction';
import { AllowedTextReader, AS_TEXT, TokenReader } from '@/runtime/expressions/attribute-values';
import { synchronousExpression } from '@/runtime/expressions/expressions';
import { tokenAttribute } from '@/stylesheet/syntax';
import { LANG_READER } from './control.ts';

/** The values `letter-value` may have, and whether each is alphabetic. */
const LETTER_VALUES: ReadonlyMap<string, boolean> = new Map(Object.entries({ alphabetic: true, traditional: false }));

/** Whether `grouping-size` may say a value: one integer, with XML whitespace round it (exemplar's choice). */
function isGroupingSize(value: string): boolean {
  const [size, ...more] = splitWhitespace(value);
  return size !== undefined && more.length === 0 && isIntegerLexical(size);
}

// Readers of the attributes of `xsl:number`, which hold nothing.
const FORMAT_READER = new NumberFormatReader();
const LETTER_VALUE_READER = new TokenReader('letter-value', LETTER_VALUES);
const GROUPING_SIZE_READER = new AllowedTextReader('grouping-size', isGroupingSize);
const START_AT_READER = new StartAtReader('start-at');

/** `xsl:number`: a node's number among its siblings or ancestors, or the numbers an expression gives, written by a format. */
export function compileNumber(compiler: ElementCompiler): Instruction {
  const { element, stylesheet, frame, location, isBackwardsCompatible } = compiler;
  const value = compiler.compileExpression('value');
  const hasCountingAttributes = ['select', 'level', 'count', 'from'].some(
    (name) => element.attribute(name) !== undefined
  );
  if (value !== undefined && hasCountingAttributes)
    compiler.fail('XTSE0975', 'xsl:number with a value attribute counts nothing', 'value');
  // The node counted is chosen at once, so what select reads is fetched before the run.
  const selectExpression = frame.within(SYNCHRONOUS_CODE, () => compiler.compileExpression());
  const select = selectExpression === undefined ? undefined : synchronousExpression(selectExpression);
  const level = (tokenAttribute(element, 'level') ?? 'single') as NumberLevel;
  /** An attribute's pattern compiled, or undefined without the attribute. */
  const compilePatternAttribute = (attribute: string) => {
    const text = element.attribute(attribute);
    return text === undefined ? undefined : compilePattern(element, text, attribute, stylesheet, frame);
  };
  const count = compilePatternAttribute('count');
  const from = compilePatternAttribute('from');
  const isInvariant = !/\$|current\(/v.test(`${element.attribute('count') ?? ''}${element.attribute('from') ?? ''}`);
  const counter = new NodeCounter(select, level, count, from, isInvariant);
  const formatter = new NumberFormatter({
    format: compiler.compileAttributeValue('format', FORMAT_READER),
    ordinal: compiler.compileAttributeValue('ordinal', AS_TEXT),
    letterValue: compiler.compileCheckedValue(LETTER_VALUE_READER),
    groupingSeparator: compiler.compileAttributeValue('grouping-separator', AS_TEXT),
    groupingSize: compiler.compileCheckedValue(GROUPING_SIZE_READER),
    startAt: compiler.compileCheckedValue(START_AT_READER),
  });
  const lang = compiler.compileCheckedValue(LANG_READER);
  return new NumberInstruction(location, value, counter, formatter, isBackwardsCompatible, lang);
}
