import { type Awaitable, type DynamicContext, locateRejection } from '@exemplarjs/xpath/internal';
import type { Output } from '@/runtime/output/output';
import { bindParameters, type TemplateParameter } from '@/runtime/templates/template-parameters';
import { BodyInstruction, errorAtInstruction, type Instruction, runInstruction } from '../instruction.ts';

/** The body of a template with parameters: the parameters bound to the values passed or their defaults, then the content. */
export class TemplateBodyInstruction extends BodyInstruction {
  readonly parameters: readonly TemplateParameter[];

  constructor(parameters: readonly TemplateParameter[], body: Instruction) {
    super(undefined, body);
    this.parameters = parameters;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    const { body } = this;
    const bound = bindParameters(this.parameters, 0, context);
    if (bound !== undefined) return bound.then(() => runInstruction(body, context, out));
    // The catch is inline, as a helper call costs recursion depth.
    try {
      return locateRejection(body.run(context, out), errorAtInstruction, body);
    } catch (error) {
      throw errorAtInstruction(error, body);
    }
  }
}
