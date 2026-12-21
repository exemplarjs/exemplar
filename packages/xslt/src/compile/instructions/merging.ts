import { isNcName } from '@exemplarjs/xml/internal';
import { sequenceTypeOf } from '@exemplarjs/xpath/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor } from '@/compile/sequence-constructors';
import { SnapshotExpression } from '@/functions/xslt-functions';
import { MergeInstruction } from '@/instructions/grouping/merge-instruction';
import {
  comparisonSignatureOf,
  ForEachItemMergeSource,
  ForEachSourceMergeSource,
  KEY_COMPARISON_ATTRIBUTES,
  createKeyOrderCheck,
  type MergeKey,
  type MergeSource,
  SelectMergeSource,
} from '@/instructions/grouping/merge-sources';
import type { Instruction } from '@/instructions/instruction';
import { AS_TEXT } from '@/runtime/expressions/attribute-values';
import { ConvertedValue } from '@/runtime/expressions/expressions';
import { tokenAttribute } from '@/stylesheet/syntax';
import { compileSortKey } from './control.ts';
import { compileSourceDocumentReader } from './sources.ts';

/** The type `xsl:merge-source` converts `for-each-source` to: the URIs of documents. */
const SOURCE_URIS_TYPE = sequenceTypeOf('xs:string*');

/** Compiles one `xsl:merge-key`. */
function compileMergeKey(compiler: ElementCompiler): MergeKey {
  const comparisonAttributes = KEY_COMPARISON_ATTRIBUTES.map((name) => compiler.compileAttributeValue(name, AS_TEXT));
  const { baseURI, evaluationContext } = compiler;
  const comparisonSignature = comparisonSignatureOf(
    comparisonAttributes,
    baseURI,
    evaluationContext.defaultCollation.uri
  );
  return { ...compileSortKey(compiler), comparisonSignature };
}

/** Compiles one `xsl:merge-source`. */
function compileMergeSource(compiler: ElementCompiler, index: number): MergeSource {
  const name = tokenAttribute(compiler.element, 'name');
  if (name !== undefined && !isNcName(name)) compiler.fail('XTSE0020', `"${name}" is not a name`, 'name');
  const selectExpression = compiler.compileRequiredExpression();
  const select = compiler.booleanAttribute('streamable') ? new SnapshotExpression(selectExpression) : selectExpression;
  const forEachItem = compiler.compileExpression('for-each-item');
  const forEachSource = compiler.compileExpression('for-each-source');
  if (forEachItem !== undefined && forEachSource !== undefined)
    compiler.fail('XTSE3195', 'xsl:merge-source has for-each-item or for-each-source, not both');
  const keys = compiler.xsltChildCompilers('merge-key').map((child) => compileMergeKey(child));
  const sortsBeforeMerge = compiler.booleanAttribute('sort-before-merge');
  const config = { name: name ?? `#${index}`, select, keys, sortsBeforeMerge };
  if (forEachItem !== undefined) return new ForEachItemMergeSource(config, forEachItem);
  if (forEachSource === undefined) return new SelectMergeSource(config);
  const uris = new ConvertedValue(forEachSource, SOURCE_URIS_TYPE, 'for-each-source');
  return new ForEachSourceMergeSource(config, uris, compileSourceDocumentReader(compiler));
}

/**
 * `xsl:merge`: the input sequences of its merge sources, each already in key order, merged into
 * one; the merge action runs once for each group of items with equal keys.
 */
export function compileMerge(compiler: ElementCompiler): Instruction {
  const sources = compiler.xsltChildCompilers('merge-source').map((child, index) => compileMergeSource(child, index));
  // The content model asks for a merge source and an action.
  const first = sources[0] as MergeSource;
  const actionCompiler = compiler.xsltChildCompilers('merge-action')[0] as ElementCompiler;
  if (sources.some((source) => source.keys.length !== first.keys.length))
    compiler.fail('XTSE2200', 'Every xsl:merge-source must have the same number of merge keys');
  const names = sources.map((source) => source.name);
  if (new Set(names).size !== names.length) compiler.fail('XTSE3190', 'Two merge sources have the same name');
  // The merge action sees the group it runs for as the current merge group.
  const { frame } = compiler;
  const mark = frame.mark();
  const slot = frame.reserve();
  const action = frame.within({ mergeSlots: { slot, sourceNames: names } }, () => compileConstructor(actionCompiler));
  frame.release(mark);
  return new MergeInstruction(compiler.location, sources, createKeyOrderCheck(sources), slot, action);
}
