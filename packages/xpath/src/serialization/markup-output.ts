import { inScopeNamespaces, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import { isAllWhitespace } from '@exemplarjs/xml/internal';
import { isHtmlElement, MarkupWriter, toNameSet } from './markup-writer.ts';
import type { OutputPart } from './sequence-normalization.ts';
import {
  escapingMarkerOf,
  expandedName,
  HTML5_VERSION,
  type SerializationParameters,
} from './serialization-parameters.ts';
import { walkTree } from './xml-output.ts';

/** Inline elements, next to which indentation adds no whitespace: HTML 4's %inline and HTML5's phrasing content. */
const INLINE = toNameSet(
  'a abbr acronym applet audio b basefont bdi bdo big br button canvas cite code data datalist del dfn em embed font i iframe img input ins kbd label map mark math meter noscript object output picture progress q ruby s samp script select slot small span strike strong sub sup svg template textarea time tt u var video wbr'
);

/** Elements inside which indentation adds nothing. */
const UNINDENTED = toNameSet('pre script style title textarea');

const TEXT = NodeKind.TEXT;
const ELEMENT = NodeKind.ELEMENT;
const COMMENT = NodeKind.COMMENT;
const PROCESSING_INSTRUCTION = NodeKind.PROCESSING_INSTRUCTION;

/** Whether an element's children are indented: only elements and whitespace among them, none inline, and nothing that stops it. */
function indentsChildren(
  element: XdmNode,
  children: readonly XdmNode[],
  parameters: SerializationParameters,
  xhtml: boolean,
  html5: boolean
): boolean {
  const { indent, suppressIndentation } = parameters;
  if (!indent) return false;
  if (isHtmlElement(element.namespaceURI, xhtml, html5) && UNINDENTED.has(element.localName.toLowerCase()))
    return false;
  if (suppressIndentation.length > 0 && suppressIndentation.includes(expandedName(element))) return false;
  return children.every((child) => {
    if (child.kind === TEXT) return isAllWhitespace(child.stringValue);
    return child.kind !== ELEMENT || !INLINE.has(child.localName.toLowerCase());
  });
}

/** Starts an element through the writer: its name, the namespaces it declares, or all in scope for the first written, and its attributes. */
function startElement(writer: MarkupWriter, element: XdmNode, indents: boolean, isFirst: boolean): void {
  const { prefix, localName, namespaceURI } = element.nodeName as QName;
  writer.startElement(prefix, localName, namespaceURI, indents);
  const { tree, index } = element;
  if (isFirst) for (const binding of inScopeNamespaces(tree, index)) writer.namespace(binding.prefix, binding.uri);
  else {
    const limit = tree.declarationLimit(index);
    for (let declaration = tree.firstDeclaration(index); declaration < limit; declaration++)
      writer.namespace(tree.namespacePrefixes[declaration] as string, tree.namespaceURIs[declaration] as string);
  }
  for (const attribute of element.attributes()) {
    const name = attribute.nodeName as QName;
    writer.attribute(name.prefix, name.localName, name.namespaceURI, attribute.stringValue);
  }
}

/** Writes text, a comment or a processing instruction through the writer, or turns escaping off or on at a marker. */
function writeLeaf(writer: MarkupWriter, node: XdmNode, parameters: SerializationParameters): void {
  const marker = escapingMarkerOf(node, parameters);
  if (marker !== undefined) writer.setEscapingDisabled(marker === 'disable');
  else if (node.kind === COMMENT) writer.comment(node.stringValue);
  else if (node.kind === PROCESSING_INSTRUCTION) writer.processingInstruction(node.localName, node.stringValue);
  else writer.text(node.stringValue);
}

/** A normalized sequence written by the HTML or XHTML method, through a markup writer; see `MarkupWriter`. */
export function markupOutput(
  parts: readonly OutputPart[],
  parameters: SerializationParameters,
  method: 'html' | 'xhtml'
): string {
  const writer = new MarkupWriter(parameters, method);
  const xhtml = method === 'xhtml';
  const html5 = parameters.htmlVersion >= HTML5_VERSION;
  let written = false;
  for (const part of parts) {
    const marker = typeof part === 'string' ? undefined : escapingMarkerOf(part, parameters);
    if (marker !== undefined) {
      writer.setEscapingDisabled(marker === 'disable');
      continue;
    }
    if (parameters.indent && written && typeof part !== 'string') writer.lineBreak();
    written = true;
    if (typeof part === 'string') writer.textItem(part);
    else
      walkTree<true>(part, {
        open: (element, parent) => {
          const children = element.children();
          const indents = indentsChildren(element, children, parameters, xhtml, html5);
          startElement(writer, element, indents, parent === undefined);
          return { opened: true, children };
        },
        leaf: (node) => writeLeaf(writer, node, parameters),
        close: () => writer.endElement(),
      });
  }
  return writer.finish();
}
