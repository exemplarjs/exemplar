import { NodeKind } from '@/node-kind';
import { baseURI } from './base-uri.ts';
import { inScopeNamespaces } from './namespaces.ts';
import { TreeBuilder } from './tree-builder.ts';
import { TreeWalker } from './tree-walker.ts';
import { NO_NODE, type Tree } from './tree.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { COMMENT, DOCUMENT, ELEMENT, TEXT } = NodeKind;

/** What takes the namespace declarations of an element just started, as a builder or a writer does. */
type NamespaceTarget = Pick<TreeBuilder, 'namespace'>;

/** Declares on the element a target has just started the namespaces an element of a tree declares. */
export function copyDeclarations(tree: Tree, element: number, target: NamespaceTarget): void {
  const limit = tree.declarationLimit(element);
  for (let declaration = tree.firstDeclaration(element); declaration < limit; declaration++) {
    target.namespace(tree.namespacePrefixes[declaration] as string, tree.namespaceURIs[declaration] as string);
  }
}

/** Declares on the element a target has just started every namespace in scope for an element of a tree, but xml. */
export function copyInScopeNamespaces(tree: Tree, element: number, target: NamespaceTarget): void {
  for (const { prefix, uri } of inScopeNamespaces(tree, element)) if (prefix !== 'xml') target.namespace(prefix, uri);
}

/** Gives a node just copied the base URI its original has of its own, if any. */
function copyBaseURI(tree: Tree, node: number, builder: TreeBuilder, copied: number): void {
  const base = tree.baseURIs.get(node);
  if (base !== undefined) builder.setBaseURI(copied, base);
}

/** Starts an element of a tree in a builder that shares its names: its name, base URI, namespace declarations and attributes. */
function copyElementStart(tree: Tree, element: number, builder: TreeBuilder): void {
  copyBaseURI(tree, element, builder, builder.startElement(tree.nameCodes[element] as number));
  copyDeclarations(tree, element, builder);
  copyAttributes(tree, element, builder);
}

/** Adds to the element a builder has just started the attributes of an element of a tree. */
function copyAttributes(tree: Tree, element: number, builder: TreeBuilder): void {
  const limit = tree.attributeLimit(element);
  for (let attribute = tree.firstAttribute(element); attribute < limit; attribute++) {
    builder.attribute(
      tree.attributeNames[attribute] as number,
      tree.attributeValues[attribute] as string,
      tree.attributeFlags[attribute] as number
    );
  }
}

/**
 * Adds a node of a tree to a builder that shares its names, exactly as it is, with its own base URI: a
 * text node, comment or processing instruction whole, a document or element started, for the builder to end later.
 */
export function copyNodeStart(tree: Tree, node: number, builder: TreeBuilder): void {
  const kind = tree.kinds[node];
  if (kind === ELEMENT) copyElementStart(tree, node, builder);
  else if (kind === TEXT) builder.text(tree.stringValue(node));
  else if (kind === DOCUMENT) {
    builder.startDocument(tree.documentURI);
    copyBaseURI(tree, node, builder, builder.current);
  } else if (kind === COMMENT) builder.comment(tree.stringValue(node));
  // The node arrays hold no other kind than a processing instruction.
  else
    copyBaseURI(
      tree,
      node,
      builder,
      builder.processingInstruction(tree.nameCodes[node] as number, tree.stringValue(node))
    );
}

/** An exact copy of a tree, with the same names, without some of its nodes and what they hold; they are given in document order. */
export function copyTreeWithout(tree: Tree, excluded: readonly number[]): Tree {
  const builder = new TreeBuilder({ names: tree.names, expectedNodes: tree.size });
  const walker = new TreeWalker(tree);
  let nextExcluded = 0;
  while (walker.next()) {
    const { node } = walker;
    if (walker.isEnd) builder.endElement();
    else if (node === excluded[nextExcluded]) {
      walker.skip();
      // The nodes it holds go with it, whether or not they are named too.
      const end = tree.ends[node] as number;
      while (nextExcluded < excluded.length && (excluded[nextExcluded] as number) < end) nextExcluded++;
    } else copyNodeStart(tree, node, builder);
  }
  for (const [name, entity] of tree.unparsedEntities) builder.addUnparsedEntity(name, entity);
  return builder.finish();
}

/**
 * A document whose only child is an exact copy of an element of a tree, with the same names: the
 * element declares every namespace in scope for it, and the document has the base URI its parent has.
 */
export function copyElementAsDocument(tree: Tree, element: number, documentURI: string | null): Tree {
  const builder = new TreeBuilder({ names: tree.names, expectedNodes: (tree.ends[element] as number) - element + 1 });
  builder.startDocument(documentURI);
  const parent = tree.parent(element);
  const base = parent === NO_NODE ? null : baseURI(tree, parent);
  if (base !== null) builder.setBaseURI(builder.current, base);
  copyBaseURI(tree, element, builder, builder.startElement(tree.nameCodes[element] as number));
  copyInScopeNamespaces(tree, element, builder);
  copyAttributes(tree, element, builder);
  const walker = new TreeWalker(tree, element);
  walker.next(); // Past the element's start, copied above.
  while (walker.next()) {
    if (walker.isEnd) builder.endElement();
    else copyNodeStart(tree, walker.node, builder);
  }
  builder.endDocument();
  for (const [name, entity] of tree.unparsedEntities) builder.addUnparsedEntity(name, entity);
  return builder.finish();
}
