import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { ErrorFactory, trimWhitespace } from '@exemplarjs/xml/internal';
import { type ResolvedName, splitEQName } from '@exemplarjs/xpath/internal';
import { XsltException } from '@/errors';

/** The id of a component of a kind, with a name's key and, for a function, its arity. */
export function componentId(kind: string, key: string, arity?: number): string {
  return arity === undefined ? `${kind} ${key}` : `${kind} ${key}#${arity}`;
}

/** The errors for a name that is not a name, and for one whose prefix is not declared. */
export interface NameErrors {
  readonly invalid: string;
  readonly unbound: string;
}

/** The errors for a name written in the stylesheet. */
export const STATIC_NAME_ERRORS: NameErrors = { invalid: 'XTSE0020', unbound: 'XTSE0280' };

/** The errors for a name an attribute value template computes: one that is not a name (§2.14), and one whose prefix is not declared. */
export const DYNAMIC_NAME_ERRORS: NameErrors = { invalid: 'XTDE0030', unbound: 'XTDE0290' };

/**
 * A prefixed QName or `Q{uri}local` resolved by the namespaces in scope, unprefixed in `defaultNamespace`; `codes`
 * for one that is no name and an undeclared prefix, located at `location` in `attribute`.
 */
export function resolveName(
  text: string,
  namespaces: ReadonlyMap<string, string>,
  defaultNamespace: string,
  codes: NameErrors,
  location: Location | undefined,
  attribute: string | undefined
): ResolvedName {
  const name = trimWhitespace(text);
  const eqName = splitEQName(name);
  if (eqName === undefined)
    throw ErrorFactory.create(XsltException, codes.invalid, `"${name}" is not a name`, location, attribute);
  const { uri, prefix, localName } = eqName;
  const namespaceURI = uri ?? (prefix === '' ? defaultNamespace : namespaces.get(prefix));
  if (namespaceURI === undefined) {
    const message = `The prefix ${prefix} of "${name}" is not declared`;
    throw ErrorFactory.create(XsltException, codes.unbound, message, location, attribute);
  }
  return { namespaceURI, localName, prefix };
}

/** A name as it is written: `prefix:local`, or the local name alone. */
export function qualifiedName(name: { readonly prefix: string; readonly localName: string }): string {
  return name.prefix === '' ? name.localName : `${name.prefix}:${name.localName}`;
}

/** The namespaces in scope for a node, or for the element of an attribute or other node in one, by prefix; the default namespace under `''`. */
export function namespacesOf(node: XdmNode): Map<string, string> {
  const element = node.kind === NodeKind.ELEMENT ? node : node.parent;
  return new Map(element?.inScopeNamespaces().map(({ prefix, uri }) => [prefix, uri]));
}

/** Whether a name passes a name test. */
export function nameTestMatches(test: NameTest, namespaceURI: string, localName: string): boolean {
  return (
    (test.namespaceURI === undefined || test.namespaceURI === namespaceURI) &&
    (test.localName === undefined || test.localName === localName)
  );
}

/** What a name test matches: a namespace and a local name, each undefined for any. */
export interface NameTest {
  readonly namespaceURI: string | undefined;
  readonly localName: string | undefined;
}
