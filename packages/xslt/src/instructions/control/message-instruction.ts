import { isAtomicValue, isNode, NodeKind, type XdmItem, type XdmNode, type XdmValue } from '@exemplarjs/xdm';
import { itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { Location } from '@exemplarjs/xml';
import {
  after,
  type Awaitable,
  type DynamicContext,
  flatten,
  serializationParameters,
  serialized,
} from '@exemplarjs/xpath/internal';
import { callListener, dynamicError } from '@/errors';
import { FINISHED } from '@/runtime/core';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import { OutputRole } from '@/runtime/output/output';
import { TreeOutput } from '@/runtime/output/tree-output';
import { transformOf } from '@/runtime/transform/transform';
import { Instruction } from '../instruction.ts';
import type { MessageContent } from './message-content.ts';

const { TEMPORARY } = OutputRole;

/** How an item that is neither a node nor an atomic value is shown in a message's text. */
const ADAPTIVE_SERIALIZATION = { ...serializationParameters(undefined), method: 'adaptive' as const };

/** Whether a document can hold an item as content: an atomic value, or a node that is not an attribute or namespace. */
function isDocumentContent(item: XdmItem): boolean {
  if (isAtomicValue(item)) return true;
  return isNode(item) && item.kind !== NodeKind.ATTRIBUTE && item.kind !== NodeKind.NAMESPACE;
}

/**
 * The document a message makes (XSLT §23.1): its content as a document's content (§5.7.1), with what a
 * document cannot hold as text, a node by its string value and a map or function as the adaptive method writes it.
 */
export function messageDocumentOf(content: XdmValue, context: DynamicContext): XdmNode {
  const tree = TreeOutput.ofDocument(transformOf(context).names, TEMPORARY);
  for (const item of itemsOf(flatten(content))) {
    if (isDocumentContent(item)) tree.append(new SingletonSequence(item));
    else tree.text(isNode(item) ? item.stringValue : serialized(new SingletonSequence(item), ADAPTIVE_SERIALIZATION));
  }
  return tree.finishDocument();
}

/**
 * Raises the error of a message that terminates: its text as the description, `defaultDescription` when it has none,
 * and its document as the value.
 */
export function failWithMessage(
  code: string,
  document: XdmNode,
  defaultDescription: string,
  text = document.stringValue
): never {
  return dynamicError(code, text === '' ? defaultDescription : text, new SingletonSequence(document));
}

/** `xsl:message`: its content given to the run's listener; an error with its `error-code` when it terminates. */
export class MessageInstruction extends Instruction {
  readonly content: MessageContent;
  /** Whether it terminates the transform; undefined for no. */
  readonly terminate: AttributeValue<boolean> | undefined;

  constructor(location: Location | undefined, content: MessageContent, terminate: AttributeValue<boolean> | undefined) {
    super(location);
    this.content = content;
    this.terminate = terminate;
  }

  run(context: DynamicContext): Awaitable<void> {
    return after(this.content.contentOf(context), (content) => this.deliver(content, context));
  }

  /**
   * Gives the message to the listener, and raises its error when its `terminate` says so as it runs, with the
   * content as a document for the error's value.
   */
  deliver(content: XdmValue, context: DynamicContext): Awaitable<void> {
    const terminates = this.terminate?.valueOf(context) === true;
    const errorCode = this.content.codeOf(context);
    const { listener } = transformOf(context).settings;
    if (listener.message === undefined && !terminates) return FINISHED;
    const document = messageDocumentOf(content, context);
    const text = document.stringValue;
    callListener(() => listener.message?.({ content, text, terminate: terminates, errorCode }));
    if (!terminates) return FINISHED;
    return failWithMessage(errorCode, document, 'xsl:message terminated the transform', text);
  }
}
