import type { NameTable } from '@/names/name-table';
import { XdmNode } from '@/node/xdm-node';
import { NodeInt32Column, NodeUint8Column, sharedTextOffsets, TEXT_SKELETON } from '@/tree/skeletons';
import { NO_ENTRIES, NO_INT32S, NO_STRINGS, NO_UINT8S, Tree } from '@/tree/tree';

/** The lone text node's skeleton columns, read once, as every lone text node's tree shares them. */
const KINDS = TEXT_SKELETON.uint8At(NodeUint8Column.KINDS);
const PARENTS = TEXT_SKELETON.int32At(NodeInt32Column.PARENTS);
const ENDS = TEXT_SKELETON.int32At(NodeInt32Column.ENDS);
const NAME_CODES = TEXT_SKELETON.int32At(NodeInt32Column.NAME_CODES);
const ATTRIBUTE_OFFSETS = TEXT_SKELETON.int32At(NodeInt32Column.ATTRIBUTE_OFFSETS);

/**
 * A new text node that belongs to no element, as XSLT and XQuery construct one on its own. Its tree
 * holds it alone, sharing the lone text node's skeleton, and its text's offsets when the text is short,
 * so it costs far less than building one.
 *
 * ```ts
 * const node = createTextNode(names, 'abc');
 * node.stringValue; // 'abc'
 * node.parent; // null
 * ```
 */
export function createTextNode(names: NameTable, text: string): XdmNode {
  const tree = new Tree({
    names,
    size: 1,
    kinds: KINDS,
    parents: PARENTS,
    ends: ENDS,
    nameCodes: NAME_CODES,
    textOffsets: sharedTextOffsets(1, text.length),
    attributeOffsets: ATTRIBUTE_OFFSETS,
    text,
    contents: NO_ENTRIES,
    attributeCount: 0,
    attributeOwners: NO_INT32S,
    attributeNames: NO_INT32S,
    attributeValues: NO_STRINGS,
    attributeFlags: NO_UINT8S,
    namespaceOwners: NO_INT32S,
    namespacePrefixes: NO_STRINGS,
    namespaceURIs: NO_STRINGS,
    documentURI: null,
    baseURIs: NO_ENTRIES,
    unparsedEntities: NO_ENTRIES,
  });
  return XdmNode.of(tree, 0);
}
