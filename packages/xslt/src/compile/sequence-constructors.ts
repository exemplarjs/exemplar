import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import {
  type Binding,
  type Expression,
  expandedKey,
  IfExpression,
  LetExpression,
  type VariableScope,
} from '@exemplarjs/xpath/internal';
import { isDynamicError } from '@/errors';
import { ChooseInstruction } from '@/instructions/control/choose-instruction';
import { IfInstruction } from '@/instructions/control/if-instruction';
import { VariableInstruction } from '@/instructions/control/variable-instruction';
import { FailingInstruction } from '@/instructions/failing-instruction';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import {
  ConditionalSequenceInstruction,
  type SequenceCondition,
} from '@/instructions/sequences/conditional-sequence-instruction';
import { SequenceConstructorInstruction } from '@/instructions/sequences/sequence-constructor-instruction';
import { SequenceInstruction } from '@/instructions/values/sequence-instruction';
import { BodyValue, ConstructedValue, EMPTY_SEQUENCE_EXPRESSION } from '@/runtime/expressions/expressions';
import { EXSLT_DOCUMENT_KEY, isExtensionInstruction, isXslt } from '@/stylesheet/syntax';
import { categoryOf, findElementEntry } from '@/stylesheet/vocabulary';
import { ElementCompiler } from './element-compiler.ts';
import { Frame } from './frame.ts';
import * as calls from './instructions/calls.ts';
import * as construct from './instructions/construct.ts';
import * as control from './instructions/control.ts';
import * as errorHandling from './instructions/error-handling.ts';
import * as grouping from './instructions/grouping.ts';
import * as iteration from './instructions/iteration.ts';
import * as merging from './instructions/merging.ts';
import * as numbering from './instructions/numbering.ts';
import * as results from './instructions/results.ts';
import * as sources from './instructions/sources.ts';
import * as strings from './instructions/strings.ts';
import type { StylesheetCompiler } from './stylesheet-compiler.ts';

/** Compiles one instruction element, with the frame's variables in scope. */
type InstructionCompiler = (compiler: ElementCompiler) => Instruction;

/** The compiler of each instruction, by local name. */
const INSTRUCTION_COMPILERS: ReadonlyMap<string, InstructionCompiler> = new Map(
  Object.entries({
    'analyze-string': strings.compileAnalyzeString,
    'apply-imports': calls.compileNextMatch,
    'apply-templates': calls.compileApplyTemplates,
    assert: errorHandling.compileAssert,
    attribute: construct.compileAttribute,
    break: iteration.compileBreak,
    'call-template': calls.compileCallTemplate,
    choose: control.compileChoose,
    comment: construct.compileComment,
    copy: construct.compileCopy,
    'copy-of': construct.compileCopyOf,
    document: construct.compileDocument,
    element: construct.compileElement,
    evaluate: sources.compileEvaluate,
    'for-each': control.compileForEach,
    'for-each-group': grouping.compileForEachGroup,
    // A fork runs its children in turn, as a tree needs no forking.
    fork: compileConstructor,
    if: control.compileIf,
    iterate: iteration.compileIterate,
    map: results.compileMap,
    'map-entry': results.compileMapEntry,
    merge: merging.compileMerge,
    message: errorHandling.compileMessage,
    namespace: construct.compileNamespace,
    'next-iteration': iteration.compileNextIteration,
    'next-match': calls.compileNextMatch,
    number: numbering.compileNumber,
    'on-empty': construct.compileSequence,
    'on-non-empty': construct.compileSequence,
    'perform-sort': results.compilePerformSort,
    'processing-instruction': construct.compileProcessingInstruction,
    'result-document': results.compileResultDocument,
    sequence: construct.compileSequence,
    'source-document': sources.compileSourceDocument,
    text: construct.compileText,
    try: errorHandling.compileTry,
    'value-of': construct.compileValueOf,
    variable: control.compileVariable,
    'where-populated': results.compileWherePopulated,
  })
);

/** The compiler of each extension instruction this processor has, by expanded name. */
const EXTENSION_INSTRUCTION_COMPILERS: Readonly<Record<string, InstructionCompiler>> = {
  [EXSLT_DOCUMENT_KEY]: results.compileResultDocument,
};

/** An instruction of a later version of XSLT, or an extension instruction: its `xsl:fallback` children run in its place; XTDE1450 when it has none and is reached. */
function compileUnknownInstruction(compiler: ElementCompiler): Instruction {
  const fallbacks = compiler.xsltChildCompilers('fallback');
  if (fallbacks.length === 0) {
    const message = `${(compiler.element.nodeName as QName).toString()} is not an instruction, and has no fallback`;
    return new FailingInstruction(compiler.location, 'XTDE1450', message);
  }
  return SequenceConstructorInstruction.of(fallbacks.map((fallback) => compileConstructor(fallback)));
}

/**
 * Compiles an `xsl:fallback` that is not run, as one of an instruction this processor has, for its static errors alone
 * (§24.2.3), once; the variables it reads are not counted as read.
 */
function checkFallback(compiler: ElementCompiler): void {
  const { element, stylesheet, frame } = compiler;
  if (!stylesheet.uncheckedFallbacks(element.tree).delete(element.index)) return;
  try {
    frame.compileUnreachable(() => compileConstructor(compiler));
  } catch (error) {
    // A dynamic error is raised only by code that runs (§2.14).
    if (!isDynamicError(error)) throw error;
  }
}

/** Checks the `xsl:fallback` children of an element for their static errors. */
function checkFallbacks(compiler: ElementCompiler): void {
  if (compiler.stylesheet.uncheckedFallbacks(compiler.element.tree).size === 0) return;
  for (const fallback of compiler.xsltChildCompilers('fallback')) checkFallback(fallback);
}

/** Whether an element is an XSLT child element, as `xsl:context-item` is, with no sequence constructor in it. */
function isChildElementWithoutConstructor(element: XdmNode): boolean {
  return isXslt(element) && categoryOf(element.localName) === 'child' && !allowsSequenceConstructor(element);
}

/** Whether an XSLT element's content model holds a sequence constructor; false for a name XSLT does not define. */
function allowsSequenceConstructor(element: XdmNode): boolean {
  return findElementEntry(element.localName)?.content?.allowsSequenceConstructor === true;
}

/**
 * Checks the fallbacks no body compiles, as they hold no sequence constructor: those of a top-level element, such as a
 * declaration or `xsl:include`, and of its child elements.
 */
export function checkTopLevelFallbacks(element: XdmNode, stylesheet: StylesheetCompiler): void {
  if (stylesheet.uncheckedFallbacks(element.tree).size === 0) return;
  if (!allowsSequenceConstructor(element)) checkFallbacks(new ElementCompiler(element, stylesheet, new Frame()));
  for (const child of element.children())
    if (isChildElementWithoutConstructor(child)) checkFallbacks(new ElementCompiler(child, stylesheet, new Frame()));
}

/** Marks a value's content as writing temporary output, as a variable's and a sort key's do; a select writes nothing. */
export function markTemporaryOutput(value: Expression | undefined): Expression | undefined {
  if (value instanceof BodyValue) value.startsTemporaryOutput = true;
  return value;
}

/** Compiles one child of a sequence constructor, an element. */
function compileChild(compiler: ElementCompiler): Instruction {
  const { element, stylesheet } = compiler;
  // An extension instruction this processor does not have runs its fallback.
  if (!isXslt(element))
    return isExtensionInstruction(element, stylesheet)
      ? (EXTENSION_INSTRUCTION_COMPILERS[expandedKey(element)] ?? compileUnknownInstruction)(compiler)
      : construct.compileLiteralElement(compiler);
  const compile = INSTRUCTION_COMPILERS.get(element.localName);
  // An element of a later version runs its fallback, which validation has checked it has (§3.10).
  if (compile === undefined) return compileUnknownInstruction(compiler);
  const instruction = compile(compiler);
  checkFallbacks(compiler);
  return instruction;
}

/** Leaves out the local variables nothing reads, so that an error or circularity in one is not raised (§9.11). */
function removeUnusedVariables(instructions: Instruction[], variables: ReadonlyMap<number, VariableScope>): void {
  for (const [index, scope] of variables) if (scope.used !== true) instructions[index] = NO_OP;
}

/** Reads the condition a child runs on from its name. */
function conditionOf(child: XdmNode): SequenceCondition {
  return isXslt(child, 'on-empty') || isXslt(child, 'on-non-empty')
    ? (child.localName as SequenceCondition)
    : undefined;
}

/**
 * Compiles a sequence constructor: the children of an element, or those given, as the instruction that runs them
 * in turn. A variable one of them declares is in scope for those after it, and no further.
 */
export function compileConstructor(
  compiler: ElementCompiler,
  children: readonly XdmNode[] = compiler.element.children()
): Instruction {
  const { frame } = compiler;
  const mark = frame.mark();
  const instructions: Instruction[] = [];
  const conditions: SequenceCondition[] = [];
  // The local variables declared here, by the instruction that declares each.
  const variables = new Map<number, VariableScope>();
  for (const child of children) {
    if (isXslt(child, 'fallback')) {
      checkFallback(compiler.forElement(child));
      continue;
    }
    const scopeBefore = frame.scope;
    conditions.push(conditionOf(child));
    if (child.kind === NodeKind.TEXT) instructions.push(construct.compileTextContent(compiler, child.stringValue));
    else instructions.push(compileChild(compiler.forElement(child)));
    if (frame.scope !== scopeBefore && frame.scope !== undefined) variables.set(instructions.length - 1, frame.scope);
  }
  removeUnusedVariables(instructions, variables);
  frame.release(mark);
  if (conditions.every((condition) => condition === undefined)) return SequenceConstructorInstruction.of(instructions);
  return new ConditionalSequenceInstruction(instructions, conditions, compiler.baseURI, frame.isAsync);
}

/**
 * The expression that gives what an instruction makes, where it only selects a value: `xsl:sequence` alone, after
 * variables, or in each branch of a choice; undefined for any other, and for variables or a choice that may wait.
 */
function toExpression(instruction: Instruction): Expression | undefined {
  if (instruction === NO_OP) return EMPTY_SEQUENCE_EXPRESSION;
  if (instruction instanceof SequenceInstruction) return instruction.select;
  if (instruction instanceof IfInstruction) return toIfExpression([instruction.test], [instruction.body], NO_OP);
  if (instruction instanceof ChooseInstruction)
    return toIfExpression(instruction.tests, instruction.bodies, instruction.otherwise);
  if (!(instruction instanceof SequenceConstructorInstruction)) return undefined;
  const value = toExpression(instruction.instructions.at(-1) as Instruction);
  if (value === undefined || value.isAsync) return undefined;
  const bindings: Binding[] = [];
  for (const variable of instruction.instructions.slice(0, -1)) {
    if (!(variable instanceof VariableInstruction) || variable.select.isAsync) return undefined;
    bindings.push({ expression: variable.select, slot: variable.slot });
  }
  return new LetExpression(bindings, value);
}

/** The expression that gives what a choice makes, where every branch only selects a value and nothing may wait. */
function toIfExpression(
  tests: readonly Expression[],
  bodies: readonly Instruction[],
  otherwise: Instruction
): Expression | undefined {
  const branches = bodies.map((body) => toExpression(body));
  const otherwiseBranch = toExpression(otherwise);
  if ([...tests, ...branches, otherwiseBranch].some((expression) => expression === undefined || expression.isAsync))
    return undefined;
  return new IfExpression(tests, branches as Expression[], otherwiseBranch as Expression);
}

/**
 * Compiles what gives an element's value as a sequence: its `select` expression, or its sequence
 * constructor; undefined when it has neither. A constructor that selects its value is that expression.
 */
export function compileValue(
  compiler: ElementCompiler,
  children: readonly XdmNode[] = compiler.element.children()
): Expression | undefined {
  // Validation has checked that an element with a select has no content beside it.
  const select = compiler.compileExpression();
  if (select !== undefined) return select;
  if (children.length === 0) return undefined;
  const body = compileConstructor(compiler, children);
  return toExpression(body) ?? new ConstructedValue(body, compiler.baseURI, compiler.frame.isAsync);
}
