import type { XdmNode } from '@exemplarjs/xdm';
import { splitWhitespace } from '@exemplarjs/xml/internal';
import { ERROR_NAMESPACE, type Expression } from '@exemplarjs/xpath/internal';
import type { ElementCompiler } from '@/compile/element-compiler';
import { compileConstructor, compileValue } from '@/compile/sequence-constructors';
import { AssertInstruction } from '@/instructions/control/assert-instruction';
import { MessageContent } from '@/instructions/control/message-content';
import { MessageInstruction } from '@/instructions/control/message-instruction';
import {
  type CatchClause,
  ERROR_VARIABLES,
  TryInstruction,
  WithoutRollbackInstruction,
} from '@/instructions/control/try-instruction';
import { type Instruction, NO_OP } from '@/instructions/instruction';
import { TokenReader } from '@/runtime/expressions/attribute-values';
import { ConstructedValue, EMPTY_SEQUENCE_EXPRESSION } from '@/runtime/expressions/expressions';
import type { NameTest } from '@/runtime/names';
import { isXslt, BOOLEAN_TOKENS } from '@/stylesheet/syntax';
import { compileSequence } from './construct.ts';

/** What reads `terminate`: yes or no; it holds nothing. */
const TERMINATE_READER = new TokenReader('terminate', BOOLEAN_TOKENS);

/** What tells whether a catch's `errors` attribute names an error: a list of name tests, `*` by default. */
function compileErrorTests({ element, stylesheet }: ElementCompiler): NameTest[] {
  return splitWhitespace(element.attribute('errors') ?? '*').map((token) =>
    stylesheet.nameTest(token, element, 'errors')
  );
}

/** What an `xsl:try` attempts: its value, but with `rollback-output="no"` its content, which cannot be undone once written. */
function compileTryBody(compiler: ElementCompiler, content: XdmNode[]): Expression {
  if (
    compiler.booleanAttribute('rollback-output', 'yes') ||
    compiler.element.attribute('select') !== undefined ||
    content.length === 0
  )
    return compileValue(compiler, content) ?? EMPTY_SEQUENCE_EXPRESSION;
  const body = new WithoutRollbackInstruction(undefined, compileConstructor(compiler, content));
  return new ConstructedValue(body, compiler.baseURI, compiler.frame.isAsync);
}

/**
 * `xsl:try`: what its `select` or sequence constructor gives, unless that raises an error, when the
 * first `xsl:catch` that names the error runs in its place. Nothing the failed attempt constructed is kept.
 */
export function compileTry(compiler: ElementCompiler): Instruction {
  const { element, frame } = compiler;
  const content = element.children().filter((child) => !isXslt(child, 'catch'));
  const tryBody = compileTryBody(compiler, content);
  const mark = frame.mark();
  const slots = ERROR_VARIABLES.map((name) => frame.declare(`Q{${ERROR_NAMESPACE}}${name}`));
  const catches = compiler
    .xsltChildCompilers('catch')
    .map((child): CatchClause => ({ tests: compileErrorTests(child), body: compileSequence(child) }));
  frame.release(mark);
  return new TryInstruction(compiler.location, tryBody, slots, catches);
}

/** The code of the error a terminating `xsl:message` raises when it names none, or names what is no name. */
const MESSAGE_TERMINATED = 'XTMM9000';

/** The code of the error a failed `xsl:assert` raises when it names none. */
const ASSERTION_FAILED = 'XTMM9001';

/** Compiles the content and error code of `xsl:message`, or of `xsl:assert`, which has the same rules (§23.2). */
function compileMessageContent(compiler: ElementCompiler, defaultCode: string): MessageContent {
  const { evaluationContext, location } = compiler;
  const select = compiler.compileExpression() ?? EMPTY_SEQUENCE_EXPRESSION;
  const body = new ConstructedValue(compileConstructor(compiler), compiler.baseURI, compiler.frame.isAsync);
  const errorCode = compiler.compileValueTemplate('error-code');
  return new MessageContent(select, body, errorCode, evaluationContext.namespaces, location, defaultCode);
}

/** `xsl:message`: its content given to the run's listener; an error with its `error-code` when it terminates. */
export function compileMessage(compiler: ElementCompiler): Instruction {
  const content = compileMessageContent(compiler, MESSAGE_TERMINATED);
  const terminate = compiler.compileCheckedValue(TERMINATE_READER);
  return new MessageInstruction(compiler.location, content, terminate);
}

/** `xsl:assert`: when the compiler checks assertions, an error unless its test holds, made as a terminating message is (§23.2). */
export function compileAssert(compiler: ElementCompiler): Instruction {
  const test = compiler.compileRequiredExpression('test');
  if (!compiler.stylesheet.checksAssertions) return NO_OP;
  const content = compileMessageContent(compiler, ASSERTION_FAILED);
  return new AssertInstruction(compiler.location, test, content);
}
