import { sequenceTypeOf } from '@exemplarjs/xpath/internal';
import { findUsedAccumulators } from '@/compile/declarations';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor } from '@/compile/sequence-constructors';
import type { Instruction } from '@/instructions/instruction';
import { EvaluateInstruction } from '@/instructions/results/evaluate-instruction';
import { SourceDocumentInstruction } from '@/instructions/results/source-document-instruction';
import { SourceDocumentReader } from '@/runtime/documents/documents';
import { TokenReader } from '@/runtime/expressions/attribute-values';
import { ConvertedValue } from '@/runtime/expressions/expressions';
import { BOOLEAN_TOKENS } from '@/stylesheet/syntax';
import { compileVariableValue } from './control.ts';

/** The types `xsl:evaluate` converts `xpath` and `with-params` to, by the function conversion rules. */
const XPATH_TYPE = sequenceTypeOf('xs:string');
const WITH_PARAMS_TYPE = sequenceTypeOf('map(xs:QName, item()*)');

/** What reads `schema-aware`, whose value changes nothing, as the built-in types are the only ones. */
const SCHEMA_AWARE_READER = new TokenReader('schema-aware', BOOLEAN_TOKENS);

/** `xsl:source-document`: its sequence constructor run with the document a URI names as the focus; the document is read as a tree. */
export function compileSourceDocument(compiler: ElementCompiler): Instruction {
  const href = compiler.compileRequiredValueTemplate('href');
  const body = compileConstructor(compiler);
  const reader = compileSourceDocumentReader(compiler);
  return new SourceDocumentInstruction(compiler.location, href, reader, body);
}

/** What reads the documents an `xsl:source-document` or `xsl:merge-source` names, with the accumulators it lists. */
export function compileSourceDocumentReader({ element, stylesheet, baseURI }: ElementCompiler): SourceDocumentReader {
  const doc = stylesheet.documentReader(element);
  return new SourceDocumentReader(doc, baseURI, findUsedAccumulators(element, stylesheet));
}

/**
 * `xsl:evaluate`: an expression given as a string, compiled when the instruction runs and evaluated with the
 * context item, parameters and namespaces it gives; one met before with the same namespaces is reused.
 */
export function compileEvaluate(compiler: ElementCompiler): Instruction {
  const { element, stylesheet } = compiler;
  const xpath = new ConvertedValue(compiler.compileRequiredExpression('xpath'), XPATH_TYPE, 'The xpath attribute');
  const contextItem = compiler.compileExpression('context-item');
  const namespaceContext = compiler.compileExpression('namespace-context');
  const selectedParameters = compiler.compileExpression('with-params');
  const withParams =
    selectedParameters &&
    new ConvertedValue(selectedParameters, WITH_PARAMS_TYPE, 'The with-params attribute', 'XTTE3165');
  const baseURI = compiler.compileValueTemplate('base-uri');
  const schemaAware = compiler.compileCheckedValue(SCHEMA_AWARE_READER);
  const type = stylesheet.asType(element);
  const parameters = compiler
    .xsltChildCompilers('with-param')
    .map((child) => ({ key: stylesheet.declaredKey(child.element), value: compileVariableValue(child, 'XTTE0590') }));
  const inputs = { xpath, namespaceContext, withParams, contextItem, baseURI, schemaAware, parameters };
  const contextOptions = stylesheet.targetExpressionOptions(element);
  return new EvaluateInstruction(compiler.location, inputs, type, contextOptions);
}
