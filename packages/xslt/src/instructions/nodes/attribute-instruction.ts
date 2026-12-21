import { collapseWhitespace, localPartOf, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import type { Output } from '@/runtime/output/output';
import { type NodeName, NodeNameReader } from './computed-node-name.ts';
import { NamedSimpleContentInstruction } from './simple-content-instruction.ts';

/** An attribute's name, and whether it is `xml:id`, whose value has its space normalized. */
export interface AttributeName extends NodeName {
  readonly isXmlId: boolean;
}

/** What resolves the name of the attribute `xsl:attribute` constructs: XTDE0855 for `xmlns` in no namespace. */
export class AttributeNameReader extends NodeNameReader {
  override read(text: string, namespace: string | undefined): AttributeName {
    const { name, uri } = super.read(text, namespace);
    if (name === 'xmlns' && uri === '') dynamicError('XTDE0855', 'An attribute cannot be named xmlns');
    return { name, uri, isXmlId: uri === XML_NAMESPACE && localPartOf(name) === 'id' };
  }
}

/** `xsl:attribute`: an attribute of the name it gives, constant and checked once, or computed as it runs. */
export class AttributeInstruction extends NamedSimpleContentInstruction<AttributeName> {
  write(out: Output, text: string, context: DynamicContext): void {
    const { name, uri, isXmlId } = this.name.valueOf(context);
    out.attribute(name, uri, isXmlId ? collapseWhitespace(text) : text);
  }
}
