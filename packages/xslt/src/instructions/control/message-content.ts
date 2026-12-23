import { EMPTY_SEQUENCE, type XdmValue } from '@exemplarjs/xdm';
import { concatenated } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import { trimWhitespace } from '@exemplarjs/xml/internal';
import {
  after,
  attempt,
  type Awaitable,
  type DynamicContext,
  errorCodeOf,
  type Expression,
} from '@exemplarjs/xpath/internal';
import type { Recovery } from '@/errors';
import { evaluateIn } from '@/runtime/core';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import { resolveName, STATIC_NAME_ERRORS } from '@/runtime/names';
import { transformOf } from '@/runtime/transform/transform';

/**
 * What a message, or an assertion that fails, is made of (XSLT §23.1): its content, `select` then its body, and its error
 * code. Making either may fail, which is recovered from: a message with no content, or the default code.
 */
export class MessageContent {
  readonly select: Expression;
  readonly body: Expression;
  /** The `error-code`, resolved as the message is made; undefined for none. */
  readonly codeTemplate: ValueTemplate | undefined;
  /** The namespaces `error-code` is resolved with: those in scope where it is written. */
  readonly namespaces: ReadonlyMap<string, string>;
  readonly defaultCode: string;
  readonly contentRecovery: Recovery;
  readonly codeRecovery: Recovery;

  constructor(
    select: Expression,
    body: Expression,
    codeTemplate: ValueTemplate | undefined,
    namespaces: ReadonlyMap<string, string>,
    location: Location | undefined,
    defaultCode: string
  ) {
    this.select = select;
    this.body = body;
    this.codeTemplate = codeTemplate;
    this.namespaces = namespaces;
    this.defaultCode = defaultCode;
    this.contentRecovery = { location, attribute: undefined, outcome: 'the message is given with no content' };
    this.codeRecovery = {
      location,
      attribute: 'error-code',
      outcome: `the message's error code is ${defaultCode} (XSLT §23.1)`,
    };
  }

  /** The code `error-code` names, or the default code when it names none or what it names is no name. */
  codeOf(context: DynamicContext): string {
    const { namespaces, codeRecovery, defaultCode } = this;
    const name = trimWhitespace(this.codeTemplate?.evaluateAsString(context)) ?? '';
    if (name === '') return defaultCode;
    try {
      return errorCodeOf(resolveName(name, namespaces, '', STATIC_NAME_ERRORS, codeRecovery.location, 'error-code'));
    } catch (error) {
      return transformOf(context).recoverFrom(error, codeRecovery, defaultCode);
    }
  }

  /** Its content; empty when making it raises an error, so that the message is still given. */
  contentOf(context: DynamicContext): Awaitable<XdmValue> {
    return attempt(
      () =>
        after(evaluateIn(this.select, context), (selected) =>
          after(evaluateIn(this.body, context), (constructed) => concatenated([selected, constructed]))
        ),
      (content) => content,
      (error) => transformOf(context).recoverFrom(error, this.contentRecovery, EMPTY_SEQUENCE)
    );
  }
}
