import { isNcName, trimWhitespace, XML_NAMESPACE, XMLNS_NAMESPACE } from '@exemplarjs/xml/internal';
import type { DynamicContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { AttributeReader } from '@/runtime/expressions/attribute-values';
import type { Output } from '@/runtime/output/output';
import { NamedSimpleContentInstruction } from './simple-content-instruction.ts';

/**
 * Checks the namespace `xsl:namespace` binds a prefix to: XTDE0930 for none, XTDE0925 for `xml` and its namespace
 * bound apart, XTDE0905 for the `xmlns` namespace.
 */
function checkNamespaceBinding(prefix: string, namespaceURI: string): void {
  if (namespaceURI === '') dynamicError('XTDE0930', 'A namespace node needs a namespace');
  if ((prefix === 'xml') !== (namespaceURI === XML_NAMESPACE))
    dynamicError('XTDE0925', `The prefix ${prefix} cannot be bound to ${namespaceURI}`);
  if (namespaceURI === XMLNS_NAMESPACE) dynamicError('XTDE0905', `"${namespaceURI}" cannot be the URI of a namespace`);
}

/** What reads the prefix `xsl:namespace` binds, trimmed: XTDE0920 for one that is no name or is `xmlns`. */
export class NamespacePrefixReader extends AttributeReader<string> {
  read(text: string): string {
    const prefix = trimWhitespace(text);
    if ((prefix !== '' && !isNcName(prefix)) || prefix === 'xmlns')
      dynamicError('XTDE0920', `"${prefix}" is not a namespace prefix`);
    return prefix;
  }
}

/** `xsl:namespace`: a namespace node binding the prefix its name gives, its binding checked each time it runs. */
export class NamespaceInstruction extends NamedSimpleContentInstruction<string> {
  write(out: Output, text: string, context: DynamicContext): void {
    const prefix = this.name.valueOf(context);
    checkNamespaceBinding(prefix, text);
    out.namespace(prefix, text);
  }
}
