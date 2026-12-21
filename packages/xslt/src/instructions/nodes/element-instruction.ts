import type { Location } from '@exemplarjs/xml';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import type { AttributeValue } from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import type { Instruction } from '../instruction.ts';
import type { NodeName } from './computed-node-name.ts';
import { ElementConstructorInstruction } from './element-constructor-instruction.ts';

/** `xsl:element`: an element of the name it gives, constant, or computed as it runs. */
export class ElementInstruction extends ElementConstructorInstruction {
  readonly name: AttributeValue<NodeName>;

  constructor(
    location: Location | undefined,
    name: AttributeValue<NodeName>,
    attributes: Instruction,
    body: Instruction,
    inheritsNamespaces: boolean
  ) {
    super(location, attributes, body, inheritsNamespaces);
    this.name = name;
  }

  startElement(context: DynamicContext, out: Output): void {
    const { name: qualifiedName, uri } = this.name.valueOf(context);
    out.startElement(qualifiedName, uri);
  }
}
