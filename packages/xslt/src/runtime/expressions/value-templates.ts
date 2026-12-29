import { isAtomicValue, isNode, NodeKind, type XdmItem, type XdmValue } from '@exemplarjs/xdm';
import {
  after,
  atomizeItem,
  type Awaitable,
  type DynamicContext,
  type Expression,
  stringValueOf,
  SYNCHRONOUS,
} from '@exemplarjs/xpath/internal';
import { evaluateIn, isAsyncRun, requireSynchronous } from '@/runtime/core';

// A module constant, as an imported enum member is read again on every use.
const { TEXT } = NodeKind;

/** A value as the text of a node: one item's string value, or the atomized items joined by a separator. */
export function textOf(value: XdmValue, separator: string): string {
  if (value.length === 1) {
    const item = value.at(0) as XdmItem;
    if (isNode(item) || isAtomicValue(item)) return item.stringValue;
  }
  if (value.length === 0) return '';
  // A promise passed where a value belongs is an error, not text.
  requireSynchronous(value);
  // Adjacent text nodes are one string, and a text node with no text is none (XSLT §5.7.2).
  const strings: string[] = [];
  let followsText = false;
  for (let position = 0; position < value.length; position++) {
    const item = value.at(position) as XdmItem;
    const isText = isNode(item) && item.kind === TEXT;
    if (!isText) for (const atom of atomizeItem(item)) strings.push(stringValueOf(atom));
    else if (item.stringValue === '') continue;
    else if (followsText) strings[strings.length - 1] += item.stringValue;
    else strings.push(item.stringValue);
    followsText = isText;
  }
  return strings.join(separator);
}

/**
 * A value template compiled (XSLT §5.6): one string, made of constant text and the text of expressions in
 * braces. `evaluateAsString` gives its text, and `evaluateAsStringAsync` waits for expressions that may.
 */
export abstract class ValueTemplate {
  /** Its text when it has no expressions; undefined otherwise. */
  readonly constantText: string | undefined;

  /** Whether one of its expressions may wait. */
  readonly isAsync: boolean;

  constructor(constantText: string | undefined, isAsync: boolean) {
    this.constantText = constantText;
    this.isAsync = isAsync;
  }

  /** Its text; PROMISE_NOT_AWAITED for an expression that waits. */
  abstract evaluateAsString(context: DynamicContext): string;

  /** Its text, or a promise of it while one of its expressions waits. */
  evaluateAsStringAsync(context: DynamicContext): Awaitable<string> {
    return this.evaluateAsString(context);
  }
}

/** A value template of constant text alone. */
export class ConstantTemplate extends ValueTemplate {
  constructor(text: string) {
    super(text, SYNCHRONOUS);
  }

  evaluateAsString(): string {
    return this.constantText as string;
  }
}

/** What separates the items of an expression in braces. */
const SPACE_SEPARATOR = new ConstantTemplate(' ');

/**
 * A value template of one expression and nothing else, its items joined by the separator another value template gives,
 * a space unless given. The separator is evaluated after the items, even when there is one.
 */
export class SingleExpressionTemplate extends ValueTemplate {
  readonly expression: Expression;
  readonly separator: ValueTemplate;
  /** Whether its text is the string value of the expression's one item, asked for with no value made. */
  readonly usesStringValue: boolean;

  constructor(expression: Expression, separator: ValueTemplate = SPACE_SEPARATOR) {
    super(undefined, expression.isAsync);
    this.expression = expression;
    this.separator = separator;
    const { type } = expression;
    this.usesStringValue =
      !expression.isAsync &&
      separator.constantText !== undefined &&
      type.cardinality !== 'many' &&
      type.items !== 'any';
  }

  /** Its text, its items joined; PROMISE_NOT_AWAITED for an expression that waits. */
  evaluateAsString(context: DynamicContext): string {
    if (this.usesStringValue) return this.expression.evaluateAsString(context) ?? '';
    const { expression } = this;
    const items = this.isAsync ? requireSynchronous(evaluateIn(expression, context)) : expression.evaluate(context);
    return this.join(items, context);
  }

  override evaluateAsStringAsync(context: DynamicContext): Awaitable<string> {
    if (!this.isAsync || !isAsyncRun(context)) return this.evaluateAsString(context);
    return after(this.expression.evaluateAsync(context), (items) => this.join(items, context));
  }

  /** The text of the items, joined by the separator, which is evaluated now. */
  join(items: XdmValue, context: DynamicContext): string {
    return textOf(items, this.separator.evaluateAsString(context));
  }
}

/** A value template of several parts, constant text and expressions in braces, each a template of its own, their text joined. */
export class CompositeTemplate extends ValueTemplate {
  readonly segments: readonly ValueTemplate[];

  constructor(segments: readonly ValueTemplate[]) {
    super(
      undefined,
      segments.some((segment) => segment.isAsync)
    );
    this.segments = segments;
  }

  evaluateAsString(context: DynamicContext): string {
    let joined = '';
    for (const segment of this.segments) joined += segment.evaluateAsString(context);
    return joined;
  }

  override evaluateAsStringAsync(context: DynamicContext): Awaitable<string> {
    if (!this.isAsync || !isAsyncRun(context)) return this.evaluateAsString(context);
    let joined = '';
    for (let index = 0; index < this.segments.length; index++) {
      const text = (this.segments[index] as ValueTemplate).evaluateAsStringAsync(context);
      if (typeof text !== 'string') return this.joinAfter(text, joined, index, context);
      joined += text;
    }
    return joined;
  }

  /** The text so far, the pending text of the segment at an index, then those after it, each waited for in turn. */
  protected async joinAfter(
    text: Promise<string>,
    joined: string,
    index: number,
    context: DynamicContext
  ): Promise<string> {
    const rest = new CompositeTemplate(this.segments.slice(index + 1));
    return joined + (await text) + (await rest.evaluateAsStringAsync(context));
  }
}
