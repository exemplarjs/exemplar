import type { NamespaceBinding } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import type { Awaitable, DynamicContext } from '@exemplarjs/xpath/internal';
import { FINISHED, isAsyncRun } from '@/runtime/core';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import type { Output } from '@/runtime/output/output';
import { Instruction } from '../instruction.ts';
import type { NodeName } from './computed-node-name.ts';
import { ElementConstructorInstruction } from './element-constructor-instruction.ts';

/** An attribute of a literal result element: its name and namespace in the result, and its value template. */
export interface LiteralAttribute extends NodeName {
  readonly template: ValueTemplate;
}

/** A literal result element: an element of the same name, with its namespaces, its attributes and its content. */
export class LiteralElementInstruction extends ElementConstructorInstruction {
  readonly name: string;
  readonly uri: string;
  readonly namespaces: readonly NamespaceBinding[];

  constructor(
    location: Location | undefined,
    name: string,
    uri: string,
    namespaces: readonly NamespaceBinding[],
    attributes: Instruction,
    body: Instruction,
    inheritsNamespaces: boolean
  ) {
    super(location, attributes, body, inheritsNamespaces);
    this.name = name;
    this.uri = uri;
    this.namespaces = namespaces;
  }

  startElement(_context: DynamicContext, out: Output): void {
    out.startElement(this.name, this.uri);
    const { namespaces } = this;
    for (let index = 0; index < namespaces.length; index++) {
      const namespace = namespaces[index] as NamespaceBinding;
      out.namespace(namespace.prefix, namespace.uri);
    }
  }
}

/** A literal result element's own attributes, written in turn; those whose values may wait are each waited for. */
export class LiteralAttributesInstruction extends Instruction {
  readonly attributes: readonly LiteralAttribute[];
  readonly isAsync: boolean;

  constructor(attributes: readonly LiteralAttribute[]) {
    super(undefined);
    this.attributes = attributes;
    this.isAsync = attributes.some(({ template }) => template.isAsync);
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { attributes } = this;
    const evaluatesAsync = this.isAsync && isAsyncRun(context);
    for (let index = 0; index < attributes.length; index++) {
      const { name, uri, template } = attributes[index] as LiteralAttribute;
      const text = evaluatesAsync ? template.evaluateAsStringAsync(context) : template.evaluateAsString(context);
      if (typeof text !== 'string') return this.writeAfter(text, index, context, out);
      out.attribute(name, uri, text);
    }
    return FINISHED;
  }

  /** Writes the attribute at an index once its text arrives, then those after it. */
  protected async writeAfter(
    pending: Promise<string>,
    index: number,
    context: DynamicContext,
    out: Output
  ): Promise<void> {
    const { name, uri } = this.attributes[index] as LiteralAttribute;
    out.attribute(name, uri, await pending);
    return new LiteralAttributesInstruction(this.attributes.slice(index + 1)).run(context, out);
  }
}
