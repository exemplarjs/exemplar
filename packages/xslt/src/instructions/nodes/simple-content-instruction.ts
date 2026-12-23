import type { Location } from '@exemplarjs/xml';
import { after, type Awaitable, type DynamicContext } from '@exemplarjs/xpath/internal';
import { FINISHED } from '@/runtime/core';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import type { Output } from '@/runtime/output/output';
import { Instruction } from '../instruction.ts';

/** What gives the text of a node an instruction makes: constant text, or a value template. */
export type SimpleContent = string | ValueTemplate;

/**
 * An instruction that makes a node from text (XSLT §5.7.2): `xsl:attribute`, `xsl:comment`, `xsl:processing-instruction`,
 * `xsl:namespace`, or a text node. The text is constant, or its `select` expression's items or its content's joined by
 * a separator, as a value template gives it, waited for where it must be.
 */
export abstract class SimpleContentInstruction extends Instruction {
  readonly content: SimpleContent;

  constructor(location: Location | undefined, content: SimpleContent) {
    super(location);
    this.content = content;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { content } = this;
    if (typeof content === 'string') this.write(out, content, context);
    else if (content.isAsync && context.environment.resources.isAsync)
      return after(content.evaluateAsStringAsync(context), (text) => this.write(out, text, context));
    else this.write(out, content.evaluateAsString(context), context);
    return FINISHED;
  }

  /** Writes the node the text makes. */
  abstract write(out: Output, text: string, context: DynamicContext): void;
}

/** A simple-content instruction whose node has a name: constant and checked once, or computed as it runs. */
export abstract class NamedSimpleContentInstruction<Name> extends SimpleContentInstruction {
  readonly name: AttributeValue<Name>;

  constructor(location: Location | undefined, content: SimpleContent, name: AttributeValue<Name>) {
    super(location, content);
    this.name = name;
  }
}
