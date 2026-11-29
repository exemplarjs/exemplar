import { XML_NAMESPACE } from '@exemplarjs/xml/internal';
import { NodeKind } from '@/node-kind';
import { NO_NODE, type Tree } from './tree.ts';

/** A prefix and the namespace URI it is bound to, as a namespace node holds them. */
export interface NamespaceBinding {
  /** The prefix, `''` for the default namespace. */
  readonly prefix: string;
  readonly uri: string;
}

/** The kind of an element, read once: these walks ask it of every element they pass. */
const ELEMENT = NodeKind.ELEMENT;

/** The binding every element has. */
const XML_BINDING: NamespaceBinding = { prefix: 'xml', uri: XML_NAMESPACE };

/** The namespaces of an element with no declaration on it or above it. */
const XML_ONLY: readonly NamespaceBinding[] = [XML_BINDING];

/**
 * The namespaces in scope for an element, one per namespace node it has: `xml` first, then the
 * innermost binding of each other prefix, the element's own declarations before its ancestors'.
 * An element that declares none has those of the nearest element above it that does, so the list
 * is made once for each declaring element and shared.
 */
export function inScopeNamespaces(tree: Tree, element: number): readonly NamespaceBinding[] {
  const owners = tree.namespaceOwners;
  if (owners.length === 0) return XML_ONLY;
  let declaring = element;
  while (declaring !== NO_NODE && owners[tree.firstDeclaration(declaring)] !== declaring)
    declaring = tree.parent(declaring);
  if (declaring === NO_NODE || tree.kind(declaring) !== ELEMENT) return XML_ONLY;
  const scopes = tree.namespaceScopes();
  let scope = scopes.get(declaring);
  if (scope === undefined) {
    scope = declaredFrom(tree, declaring);
    scopes.set(declaring, scope);
  }
  return scope;
}

/** The bindings in scope at an element, read from its declarations and those of its ancestors. */
function declaredFrom(tree: Tree, element: number): NamespaceBinding[] {
  const bindings = [XML_BINDING];
  const seen = new Set<string>(['xml']);
  const owners = tree.namespaceOwners;
  for (let node = element; node !== NO_NODE && tree.kind(node) === ELEMENT; node = tree.parent(node)) {
    for (let declaration = tree.firstDeclaration(node); owners[declaration] === node; declaration++) {
      const prefix = tree.namespacePrefixes[declaration] as string;
      if (seen.has(prefix)) continue;
      seen.add(prefix);
      const uri = tree.namespaceURIs[declaration] as string;
      // An empty URI undeclares the prefix, hiding the ancestors' bindings of it.
      if (uri !== '') bindings.push({ prefix, uri });
    }
  }
  return bindings;
}

/** The URI a prefix is bound to at an element, `''` for no default namespace, or undefined for an unbound prefix. */
export function namespaceForPrefix(tree: Tree, element: number, prefix: string): string | undefined {
  const uri = inScopeNamespaces(tree, element).find((binding) => binding.prefix === prefix)?.uri;
  return uri ?? (prefix === '' ? '' : undefined);
}
