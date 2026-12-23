import type { Location } from '@exemplarjs/xml';
import { type Awaitable, type DynamicContext, locateRejection } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { endElementAfter } from '../helpers.ts';
import { BodyInstruction, errorAtInstruction, type Instruction, runInstruction } from '../instruction.ts';

/**
 * An instruction that constructs an element: a literal result element, `xsl:element`, or `xsl:copy` of an element.
 * It starts the element, adds its attributes, those of its attribute sets first, then runs its body and ends it.
 */
export abstract class ElementConstructorInstruction extends BodyInstruction {
  /** What adds the element's attributes before its content, or `NO_OP`. */
  readonly attributes: Instruction;
  /** Whether the element's children inherit its namespaces (`inherit-namespaces`). */
  readonly inheritsNamespaces: boolean;

  constructor(location: Location | undefined, attributes: Instruction, body: Instruction, inheritsNamespaces: boolean) {
    super(location, body);
    this.attributes = attributes;
    this.inheritsNamespaces = inheritsNamespaces;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    this.startElement(context, out);
    if (!this.inheritsNamespaces) out.detachNamespaces();
    const { body } = this;
    const added = this.attributes.run(context, out);
    if (added !== undefined) return added.then(() => endElementAfter(runInstruction(body, context, out), out));
    let pending: Awaitable<void>;
    try {
      pending = locateRejection(body.run(context, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
    return endElementAfter(pending, out);
  }

  /** Starts the element, with the namespaces it has before its attributes. */
  abstract startElement(context: DynamicContext, out: Output): void;
}
