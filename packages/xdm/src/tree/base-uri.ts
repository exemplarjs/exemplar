import { type EnclosingBase, escapeAndResolveTargetURI, hasScheme, XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { NO_NAME } from '@/names/name-table';
import { NodeKind } from '@/node-kind';
import { NO_NODE, type Tree } from './tree.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT, ELEMENT, PROCESSING_INSTRUCTION } = NodeKind;

/** An `xml:base` against the base above it: an absolute URI is the base as it is written, and only a relative one is resolved. */
function resolveXmlBase(reference: string, base: string | null): string {
  return hasScheme(reference) ? reference : escapeAndResolveTargetURI(reference, base ?? undefined);
}

/** The base URI around what is read from a document, null if none. */
export function resolveURIReferences({ startURI, references }: EnclosingBase): string | null {
  let base = startURI ?? null;
  for (const reference of references) base = resolveXmlBase(reference, base);
  return base;
}

/** The URI a document, or an element at the top of an external entity, starts from, null if none; undefined for others. */
function startURIOf(tree: Tree, node: number): string | null | undefined {
  const own = tree.baseURIs.get(node);
  return own === undefined && tree.kind(node) === DOCUMENT ? tree.documentURI : own;
}

/**
 * `dm:base-uri` by XML Base: the document's or external entity's URI, with each `xml:base` below it
 * resolved in turn; text, comments and other instructions take their parent's. Null if none.
 */
export function baseURI(tree: Tree, node: number): string | null {
  const kind = tree.kind(node);
  // A processing instruction at the top of an external entity has that entity's URI.
  if (kind === PROCESSING_INSTRUCTION) {
    const own = tree.baseURIs.get(node);
    if (own !== undefined) return own;
  }
  const isContainer = kind === ELEMENT || kind === DOCUMENT;
  const element = isContainer ? node : tree.parent(node);
  const xmlBase = tree.names.lookup(XML_NAMESPACE, 'base');
  // The xml:base values from the element up, resolved afterwards from the top down.
  const pending: string[] = [];
  let base: string | null = null;
  for (let current = element; current !== NO_NODE; current = tree.parent(current)) {
    const attribute = xmlBase === NO_NAME ? NO_NODE : tree.findAttribute(current, xmlBase);
    if (attribute !== NO_NODE) pending.push(tree.attributeValue(attribute));
    const startURI = startURIOf(tree, current);
    if (startURI !== undefined) {
      base = startURI;
      break;
    }
  }
  return resolveURIReferences({ startURI: base ?? undefined, references: pending.toReversed() });
}
