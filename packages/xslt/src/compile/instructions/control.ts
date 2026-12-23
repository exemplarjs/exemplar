import { type XdmNode, XS } from '@exemplarjs/xdm';
import { trimWhitespace } from '@exemplarjs/xml/internal';
import {
  type Collation,
  Expression,
  firstItemOf,
  fitsDeclaredType,
  type StringComparer,
  stringResult,
} from '@exemplarjs/xpath/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor, compileValue, markTemporaryOutput } from '@/compile/sequence-constructors';
import { ChooseInstruction } from '@/instructions/control/choose-instruction';
import { ForEachInstruction } from '@/instructions/control/for-each-instruction';
import { IfInstruction } from '@/instructions/control/if-instruction';
import { VariableInstruction } from '@/instructions/control/variable-instruction';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import {
  AllowedTextReader,
  type AttributeValue,
  ConstantAttributeValue,
  deferredValueOf,
  derivedValueOf,
  TokenReader,
} from '@/runtime/expressions/attribute-values';
import {
  ConvertedValue,
  DocumentValue,
  EMPTY_SEQUENCE_EXPRESSION,
  ConstantValue,
} from '@/runtime/expressions/expressions';
import { CASE_ORDERS, CollationReader, defaultComparerOf } from '@/runtime/sorting/collations';
import { DataTypeReader, SORT_ORDERS, type SortKey } from '@/runtime/sorting/sorting';
import { isXslt, BOOLEAN_TOKENS } from '@/stylesheet/syntax';

/** The value of a variable with no `select`, no content and no type: a zero-length string. */
const EMPTY_STRING_VALUE = new ConstantValue(stringResult(''));

/**
 * What gives the value of `xsl:variable`, `xsl:param` or `xsl:with-param`, converted to its `as` type: its
 * `select`, its content as a document node (a sequence with `as`), or a zero-length string.
 */
export function compileVariableValue(compiler: ElementCompiler, code = 'XTTE0570'): Expression {
  const { element, stylesheet, frame, baseURI } = compiler;
  const asAttribute = element.attribute('as');
  const children = element.children();
  const select = compiler.compileExpression();
  let value: Expression;
  if (select !== undefined) value = select;
  else if (children.length === 0) value = asAttribute === undefined ? EMPTY_STRING_VALUE : EMPTY_SEQUENCE_EXPRESSION;
  else {
    // Without `as`, the content as a document node; a promise of it while the content waits.
    const content =
      asAttribute === undefined
        ? new DocumentValue(compileConstructor(compiler, children), baseURI, frame.isAsync)
        : compileValue(compiler, children);
    value = markTemporaryOutput(content) as Expression;
  }
  if (asAttribute === undefined) return value;
  const name = element.attribute('name') as string;
  const type = stylesheet.parseSequenceType(element, asAttribute);
  // A value whose static type is sure to fit the declared type needs no check and no conversion.
  if (fitsDeclaredType(value.type, type)) return value;
  // The value converted to its type, named in the error, which is `code` for one that cannot be.
  return new ConvertedValue(value, type, `The value of $${name}`, code, compiler.location);
}

/** `xsl:variable`: a local variable, in scope for the instructions after it. */
export function compileVariable(compiler: ElementCompiler): Instruction {
  const key = compiler.stylesheet.declaredKey(compiler.element);
  const value = compileVariableValue(compiler);
  const slot = compiler.frame.declare(key, value.type);
  return new VariableInstruction(compiler.location, value, slot);
}

/** `xsl:if`; one whose test can wait is a choice of one test. */
export function compileIf(compiler: ElementCompiler): Instruction {
  const test = compiler.compileRequiredExpression('test');
  const body = compileConstructor(compiler);
  const { location } = compiler;
  if (test.isAsync) return new ChooseInstruction(location, [test], [body], NO_OP);
  return new IfInstruction(location, test, body);
}

/** `xsl:choose`: the first `xsl:when` whose test holds, or `xsl:otherwise`. */
export function compileChoose(compiler: ElementCompiler): Instruction {
  const tests: Expression[] = [];
  const bodies: Instruction[] = [];
  let otherwise = NO_OP;
  for (const element of compiler.element.children()) {
    const child = compiler.forElement(element);
    if (isXslt(element, 'when')) {
      tests.push(child.compileRequiredExpression('test'));
      bodies.push(compileConstructor(child));
    } else otherwise = compileConstructor(child);
  }
  return new ChooseInstruction(compiler.location, tests, bodies, otherwise);
}

/**
 * What gives the collation an instruction compares text by: the one its `collation` attribute names, `code`
 * when unknown as it runs, else the default collation where it is written.
 */
export function compileCollation(compiler: ElementCompiler, code = 'XTDE1035'): AttributeValue<Collation> {
  const template = compiler.compileValueTemplate('collation');
  if (template === undefined) return new ConstantAttributeValue(compiler.evaluationContext.defaultCollation);
  // A known collation written out is found now; any other is found, or refused, as the instruction runs.
  const reader = new CollationReader(compiler.evaluationContext, code, compiler.location);
  return deferredValueOf(reader, template);
}

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { language: LANGUAGE } = XS;

/** Whether a `lang` value, its whitespace trimmed, is an `xs:language` or empty (XSLT §12.3, §13.1.3). */
function isLangValue(value: string): boolean {
  const trimmed = trimWhitespace(value);
  return trimmed === '' || LANGUAGE.restriction.accepts?.(trimmed) === true;
}

// Readers of `lang`, `case-order`, `order` and `stable`, which hold nothing.
export const LANG_READER = new AllowedTextReader('lang', isLangValue);
const CASE_ORDER_READER = new TokenReader('case-order', CASE_ORDERS);
const SORT_ORDER_READER = new TokenReader('order', SORT_ORDERS);
const STABLE_READER = new TokenReader('stable', BOOLEAN_TOKENS);

/**
 * What orders the text keys of an `xsl:sort` or `xsl:merge-key`: its collation, else its `lang` and `case-order`, else the
 * default collation, as the `sort` function does, although XSLT §3.7.1 keeps the two apart. A `lang` or `case-order` it
 * cannot have is XTSE0020 written and XTDE0030 computed.
 */
function compileKeyComparer(compiler: ElementCompiler): AttributeValue<StringComparer> {
  const collation = compileCollation(compiler);
  const lang = compiler.compileCheckedValue(LANG_READER);
  const caseOrder = compiler.compileCheckedValue(CASE_ORDER_READER);
  return compiler.element.attribute('collation') === undefined
    ? derivedValueOf(defaultComparerOf, collation, lang, caseOrder)
    : derivedValueOf(({ compare }) => compare, collation);
}

/** The `xsl:sort` children of an instruction, compiled, and its other children. */
export function compileSortKeys(compiler: ElementCompiler): { keys: SortKey[]; bodyChildren: XdmNode[] } {
  const keys = compiler.xsltChildCompilers('sort').map((child, index) => {
    if (index > 0 && child.element.attribute('stable') !== undefined)
      child.fail('XTSE1017', 'Only the first xsl:sort says whether the sort is stable', 'stable');
    return compileSortKey(child);
  });
  return { keys, bodyChildren: compiler.element.children().filter((child) => !isXslt(child, 'sort')) };
}

/** The order of a key with no `order`. */
const ASCENDING = new ConstantAttributeValue(1);

/** What gives a sort or merge key, `select` or content as temporary output or `.`, its order, data type and collation. */
export function compileSortKey(compiler: ElementCompiler): SortKey {
  const { element, stylesheet, frame } = compiler;
  const content = markTemporaryOutput(compileValue(compiler));
  const stable = compiler.compileCheckedValue(STABLE_READER);
  const keyExpression = content ?? stylesheet.compileExpression(element, '.', 'select', frame);
  // With XSLT 1.0 behavior a key is its first item.
  const select = compiler.isBackwardsCompatible ? firstItemOf(keyExpression) : keyExpression;
  const dataTypeReader = new DataTypeReader(compiler.evaluationContext, compiler.location);
  return {
    select,
    order: compiler.compileCheckedValue(SORT_ORDER_READER) ?? ASCENDING,
    dataType: compiler.compileCheckedValue(dataTypeReader),
    comparer: compileKeyComparer(compiler),
    stable,
  };
}

/** `xsl:for-each`: its sequence constructor run once for each selected item, sorted first when it has `xsl:sort`. */
export function compileForEach(compiler: ElementCompiler): Instruction {
  const select = compiler.compileRequiredExpression();
  const { keys, bodyChildren } = compileSortKeys(compiler);
  const body = compileConstructor(compiler, bodyChildren);
  return new ForEachInstruction(compiler.location, select, keys, body);
}
