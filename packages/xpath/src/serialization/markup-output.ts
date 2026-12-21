import { NodeKind, XdmNode } from '@exemplarjs/xdm';
import { copyDeclarations, copyInScopeNamespaces, TreeWalker } from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { MarkupWriter } from './markup-writer.ts';
import type { NormalizedItem } from './sequence-normalization.ts';
import { clarkNameOf, escapingMarkerOf, type SerializationParameters } from './serialization-parameters.ts';

/** Inline elements, next to which indentation adds no whitespace: HTML 4's %inline and HTML5's phrasing content. */
// oxfmt-ignore
const INLINE: ReadonlySet<string> = new Set(['a', 'abbr', 'acronym', 'applet', 'audio', 'b', 'basefont', 'bdi', 'bdo',
  'big', 'br', 'button', 'canvas', 'cite', 'code', 'data', 'datalist', 'del', 'dfn', 'em', 'embed', 'font', 'i',
  'iframe', 'img', 'input', 'ins', 'kbd', 'label', 'map', 'mark', 'math', 'meter', 'noscript', 'object', 'output',
  'picture', 'progress', 'q', 'ruby', 's', 'samp', 'script', 'select', 'slot', 'small', 'span', 'strike', 'strong',
  'sub', 'sup', 'svg', 'template', 'textarea', 'time', 'tt', 'u', 'var', 'video', 'wbr']);

/** Elements inside which indentation adds nothing. */
const UNINDENTED: ReadonlySet<string> = new Set(['pre', 'script', 'style', 'title', 'textarea']);

const { COMMENT, ELEMENT, PROCESSING_INSTRUCTION, TEXT } = NodeKind;

/** Whether an element's children are indented: only elements and whitespace among them, none inline, and nothing that stops it. */
function indentsChildren(element: XdmNode, writer: MarkupWriter): boolean {
  const { indent, suppressIndentation } = writer.parameters;
  if (!indent) return false;
  if (writer.isHtmlElement(element.namespaceURI) && UNINDENTED.has(element.localName.toLowerCase())) return false;
  if (suppressIndentation.length > 0 && suppressIndentation.includes(clarkNameOf(element))) return false;
  const { tree, index } = element;
  const { kinds, ends, nameCodes } = tree;
  const end = ends[index] as number;
  for (let child = index + 1; child < end; child = ends[child] as number) {
    if (kinds[child] === TEXT && !tree.isBlank(child)) return false;
    const isInline =
      kinds[child] === ELEMENT && INLINE.has(tree.names.qName(nameCodes[child] as number).localName.toLowerCase());
    if (isInline) return false;
  }
  return true;
}

/** Starts an element through the writer: its name, the namespaces it declares, or all in scope for the first written, and its attributes. */
function startElement(writer: MarkupWriter, element: XdmNode, indents: boolean, isFirst: boolean): void {
  const { prefix, localName, namespaceURI } = element.nodeName as QName;
  writer.startElement(prefix, localName, namespaceURI, indents);
  const { tree, index } = element;
  if (isFirst) copyInScopeNamespaces(tree, index, writer);
  else copyDeclarations(tree, index, writer);
  for (const attribute of element.attributes()) {
    const name = attribute.nodeName as QName;
    writer.attribute(name.prefix, name.localName, name.namespaceURI, attribute.stringValue);
  }
}

/** Writes text, a comment or a processing instruction through the writer, or turns escaping off or on at a marker. */
function writeLeaf(writer: MarkupWriter, node: XdmNode): void {
  const marker = escapingMarkerOf(node, writer.parameters);
  if (marker !== undefined) writer.setEscapingDisabled(marker === 'disable');
  else if (node.kind === COMMENT) writer.comment(node.stringValue);
  else if (node.kind === PROCESSING_INSTRUCTION) writer.processingInstruction(node.localName, node.stringValue);
  else writer.text(node.stringValue);
}

/** Writes a node and everything below it through the writer; the node itself declares every namespace it has in scope. */
function writeTree(writer: MarkupWriter, root: XdmNode): void {
  const { tree } = root;
  const walker = new TreeWalker(tree, root.index);
  while (walker.next()) {
    if (walker.isEnd) {
      writer.endElement();
      continue;
    }
    const node = XdmNode.of(tree, walker.node);
    if (node.kind === ELEMENT) startElement(writer, node, indentsChildren(node, writer), walker.node === root.index);
    else writeLeaf(writer, node);
  }
}

/** A normalized sequence written by the HTML or XHTML method, through a markup writer; see `MarkupWriter`. */
export function markupOutput(
  items: readonly NormalizedItem[],
  parameters: SerializationParameters,
  method: 'html' | 'xhtml'
): string {
  const writer = new MarkupWriter(parameters, method);
  let written = false;
  for (const part of items) {
    const isText = typeof part === 'string';
    // A marker is no item written, so no line comes before it.
    const isMarker = !isText && escapingMarkerOf(part, parameters) !== undefined;
    if (parameters.indent && written && !isText && !isMarker) writer.lineBreak();
    written ||= !isMarker;
    if (isText) writer.textItem(part);
    else writeTree(writer, part);
  }
  return writer.finish();
}
