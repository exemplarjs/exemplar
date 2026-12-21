import type { ElementCompiler } from '@/compile/element-compiler';
import { compilePattern } from '@/compile/patterns';
import { compileConstructor } from '@/compile/sequence-constructors';
import { ForEachGroupInstruction } from '@/instructions/grouping/for-each-group-instruction';
import { type Grouper, KeyGrouper, PatternGrouper } from '@/instructions/grouping/groupers';
import type { Instruction } from '@/instructions/instruction';
import { compileCollation, compileSortKeys } from './control.ts';

/** What splits the population, from the one grouping attribute the instruction has; XTSE1080 for none or several. */
function compileGrouper(compiler: ElementCompiler): Grouper {
  const { element, stylesheet, frame } = compiler;
  const names = ['group-by', 'group-adjacent', 'group-starting-with', 'group-ending-with'];
  const groupingAttributes = names.filter((name) => element.attribute(name) !== undefined);
  const [name] = groupingAttributes;
  if (name === undefined || groupingAttributes.length > 1)
    return compiler.fail('XTSE1080', 'xsl:for-each-group needs exactly one grouping attribute');
  const hasKeys = name === 'group-by' || name === 'group-adjacent';
  if (!hasKeys && (element.attribute('collation') !== undefined || element.attribute('composite') !== undefined))
    compiler.fail('XTSE1090', 'collation and composite go with group-by or group-adjacent');
  const isComposite = compiler.booleanAttribute('composite');
  if (!hasKeys) {
    const { matcher } = compilePattern(element, element.attribute(name) as string, name, stylesheet, frame);
    return new PatternGrouper(matcher, name === 'group-starting-with');
  }
  const key = compiler.compileRequiredExpression(name);
  return new KeyGrouper(key, compileCollation(compiler, 'XTDE1110'), name === 'group-adjacent', isComposite);
}

/** `xsl:for-each-group`: the selected items split into groups, and the sequence constructor run once for each. */
export function compileForEachGroup(compiler: ElementCompiler): Instruction {
  const select = compiler.compileRequiredExpression();
  const grouper = compileGrouper(compiler);
  // The sort keys and the content see the group being sorted or processed as the current group.
  const { frame, location } = compiler;
  const mark = frame.mark();
  const groupSlots = { items: frame.reserve(), key: frame.reserve() };
  const { keys, body } = frame.within({ groupSlots }, () => {
    const { keys: sortKeys, bodyChildren } = compileSortKeys(compiler);
    return { keys: sortKeys, body: compileConstructor(compiler, bodyChildren) };
  });
  frame.release(mark);
  return new ForEachGroupInstruction(location, select, grouper, keys, body, groupSlots);
}
