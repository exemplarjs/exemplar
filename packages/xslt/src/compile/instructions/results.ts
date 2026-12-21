import { isURIReference, splitWhitespace, trimWhitespace } from '@exemplarjs/xml/internal';
import type { Expression } from '@exemplarjs/xpath/internal';
import { parseNameList } from '@/compile/declarations';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor, compileValue } from '@/compile/sequence-constructors';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { MapEntryInstruction, MapInstruction } from '@/instructions/results/map-instructions';
import {
  ResultDocumentInstruction,
  OutputAttributeReader,
  ResultFormat,
  type ResultFormatAttribute,
} from '@/instructions/results/result-document-instruction';
import { WherePopulatedInstruction } from '@/instructions/results/where-populated-instruction';
import { PerformSortInstruction } from '@/instructions/values/perform-sort-instruction';
import { EMPTY_SEQUENCE_EXPRESSION } from '@/runtime/expressions/expressions';
import { isXslt } from '@/stylesheet/syntax';
import { compileSortKeys } from './control.ts';

/** `xsl:map-entry`: a map of one entry. */
export function compileMapEntry(compiler: ElementCompiler): Instruction {
  const key = compiler.compileRequiredExpression('key');
  const value: Expression = compileValue(compiler) ?? EMPTY_SEQUENCE_EXPRESSION;
  return new MapEntryInstruction(compiler.location, key, value);
}

/** `xsl:map`: the maps its sequence constructor makes, merged into one; XTDE3365 for a key given twice. */
export function compileMap(compiler: ElementCompiler): Instruction {
  const content: Expression = compileValue(compiler) ?? EMPTY_SEQUENCE_EXPRESSION;
  return new MapInstruction(compiler.location, content);
}

/** `xsl:where-populated`: what its sequence constructor makes, without the items that are empty. */
export function compileWherePopulated(compiler: ElementCompiler): Instruction {
  const content = compileValue(compiler);
  if (content === undefined) return NO_OP;
  return new WherePopulatedInstruction(compiler.location, content);
}

/** `xsl:perform-sort`: the selected or constructed items, sorted. */
export function compilePerformSort(compiler: ElementCompiler): Instruction {
  const { keys, bodyChildren } = compileSortKeys(compiler);
  const value = compileValue(compiler, bodyChildren) ?? EMPTY_SEQUENCE_EXPRESSION;
  return new PerformSortInstruction(compiler.location, value, keys);
}

/** The serialization attributes of `xsl:result-document`, each a value template, by the parameter each sets: `output-version` sets `version`. */
const RESULT_FORMAT_ATTRIBUTES = splitWhitespace(
  'method build-tree byte-order-mark cdata-section-elements doctype-public doctype-system encoding escape-uri-attributes html-version include-content-type indent item-separator json-node-output-method media-type normalization-form omit-xml-declaration standalone suppress-indentation undeclare-prefixes allow-duplicate-names version'
);

/** What says the output format of one `xsl:result-document`: the output definition it names, and its own attributes. */
function compileResultFormat(compiler: ElementCompiler): ResultFormat {
  const { element, stylesheet, evaluationContext, location } = compiler;
  const format = compiler.compileValueTemplate('format');
  // exsl:document names its output version `version`, as the parameter is.
  const versionAttribute = isXslt(element) ? 'output-version' : 'version';
  const namespaces = stylesheet.namespaces(element);
  const attributes = RESULT_FORMAT_ATTRIBUTES.flatMap((name): ResultFormatAttribute[] => {
    const attribute = name === 'version' ? versionAttribute : name;
    // A written value's element names are resolved now, with the static errors, and kept for each run.
    const reader = new OutputAttributeReader(attribute, name, namespaces, location);
    const value = compiler.compileCheckedValue(reader);
    return value === undefined ? [] : [{ name, value }];
  });
  return new ResultFormat({
    format,
    attributes,
    parameterDocument: compiler.compileValueTemplate('parameter-document'),
    characterMapKeys: parseNameList(element, 'use-character-maps', stylesheet),
    evaluationContext,
    location,
    outputs: stylesheet.outputs,
    characterMaps: stylesheet.characterMaps,
    documentCacheKey: stylesheet.parameterDocuments,
    readDocument: stylesheet.readDocument,
  });
}

/**
 * `xsl:result-document`, and EXSLT's `exsl:document`: a final result kept by its URI with its output format, or the
 * principal result for an href that is empty or names the base output URI. XTDE1480 where output is temporary,
 * XTDE1490 for a second result at one URI.
 */
export function compileResultDocument(compiler: ElementCompiler): Instruction {
  const requirements = compiler.stylesheet.requirementsOf(compiler.frame.region);
  requirements.tracksOutputState = true;
  // exsl:document may run while output is temporary, as XSLT 1.0 stylesheets that write chunks expect.
  const rejectsTemporaryOutput = isXslt(compiler.element);
  const href = compiler.compileValueTemplate('href');
  // A run finds whether a constant href names the principal result; one it computes may.
  const constantHref = href === undefined ? '' : trimWhitespace(href.constantText);
  if (constantHref === undefined) requirements.mayWritePrincipalResult = true;
  else if (isURIReference(constantHref)) requirements.resultHrefs.add(constantHref);
  else compiler.fail('XTSE0020', `The href "${constantHref}" is not a URI reference`, 'href');
  const format = compileResultFormat(compiler);
  const body = compileConstructor(compiler);
  return new ResultDocumentInstruction(compiler.location, rejectsTemporaryOutput, href, format, body);
}
