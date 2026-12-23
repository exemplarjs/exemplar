import type { XdmValue } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import {
  after,
  attempt,
  type Awaitable,
  type DynamicContext,
  effectiveBooleanValue,
  type Expression,
} from '@exemplarjs/xpath/internal';
import type { Recovery } from '@/errors';
import { evaluateIn, FINISHED } from '@/runtime/core';
import { transformOf } from '@/runtime/transform/transform';
import { Instruction } from '../instruction.ts';
import type { MessageContent } from './message-content.ts';
import { failWithMessage, messageDocumentOf } from './message-instruction.ts';

/** `xsl:assert`: an error unless its test holds, made as a terminating message is (XSLT §23.2). */
export class AssertInstruction extends Instruction {
  readonly test: Expression;
  readonly content: MessageContent;
  readonly testRecovery: Recovery;

  constructor(location: Location | undefined, test: Expression, content: MessageContent) {
    super(location);
    this.test = test;
    this.content = content;
    this.testRecovery = { location, attribute: 'test', outcome: 'the assertion fails (XSLT §23.2)' };
  }

  run(context: DynamicContext): Awaitable<void> {
    return after(this.evaluateTest(context), (isTrue) =>
      isTrue ? FINISHED : after(this.content.contentOf(context), (content) => this.fail(content, context))
    );
  }

  /** Whether the test holds; one whose value or truth raises a dynamic error fails as a false one does (§23.2). */
  evaluateTest(context: DynamicContext): Awaitable<boolean> {
    return attempt(
      () => after(evaluateIn(this.test, context), effectiveBooleanValue),
      (isTrue) => isTrue,
      (error) => transformOf(context).recoverFrom(error, this.testRecovery, false)
    );
  }

  /** Raises the error of an assertion that does not hold, with its content as the message. */
  fail(content: XdmValue, context: DynamicContext): never {
    const code = this.content.codeOf(context);
    return failWithMessage(code, messageDocumentOf(content, context), 'An assertion of the stylesheet does not hold');
  }
}
