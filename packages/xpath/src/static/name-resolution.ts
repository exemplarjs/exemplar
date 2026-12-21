import { InvalidArgumentError } from '@exemplarjs/xml';
import { ErrorFactory, isNcName, splitLexicalQName, XMLNS_NAMESPACE } from '@exemplarjs/xml/internal';
import { XPathErrorCode, xpathError } from '@/api/xpath-exception';
import type { Span, UnresolvedName } from '@/syntax/syntax-tree';
import { expandedKey, FN_NAMESPACE, type NamespaceContext } from './static-context.ts';

/** A name resolved to its namespace URI (`''` for none), with the prefix it was written with. */
export interface ResolvedName {
  readonly namespaceURI: string;
  readonly localName: string;
  readonly prefix: string;
}

/** An EQName written `Q{uri}local`. */
const BRACED_NAME = /^Q\{([^{}]*)\}(.*)$/;

/** The parts of a name written as text: `Q{uri}local` gives its URI, a lexical QName its prefix; undefined for neither. */
export function splitEQName(
  text: string
): { readonly uri?: string; readonly prefix: string; readonly localName: string } | undefined {
  const braced = BRACED_NAME.exec(text);
  if (braced === null) {
    const qName = splitLexicalQName(text);
    return qName === undefined ? undefined : { prefix: qName[0], localName: qName[1] };
  }
  const localName = braced[2] as string;
  return isNcName(localName) ? { uri: braced[1] as string, prefix: '', localName } : undefined;
}

/**
 * A name as options and parameters give one, as an expanded key: `Q{uri}local`, or a name without a prefix in no
 * namespace; InvalidArgumentError for one that is no `nameKind`, or has a prefix, which nothing here could resolve.
 */
export function toExpandedKey(name: string, nameKind = 'name'): string {
  const eqName = splitEQName(name);
  if (eqName === undefined || eqName.prefix !== '')
    throw ErrorFactory.create(
      InvalidArgumentError,
      `${name} is no ${nameKind}: write Q{uri}local for one in a namespace`
    );
  return expandedKey({ namespaceURI: eqName.uri ?? '', localName: eqName.localName });
}

/** The namespace a prefix is bound to; raises XPST0081 where the prefix was written when none is. */
export function namespaceOf(prefix: string, name: Span, context: NamespaceContext): string {
  const namespaceURI = context.resolvePrefix(prefix);
  if (namespaceURI === undefined)
    xpathError(XPathErrorCode.UNBOUND_PREFIX, `The prefix "${prefix}" is not bound to a namespace`, name, context.text);
  return namespaceURI;
}

/** Resolves a name, an unprefixed one taking `unprefixedNamespace`; XQST0070 for one in the xmlns namespace. */
function resolve(name: UnresolvedName, context: NamespaceContext, unprefixedNamespace: string): ResolvedName {
  const { localName, prefix } = name;
  let { namespaceURI } = name;
  namespaceURI ??= prefix === '' ? unprefixedNamespace : namespaceOf(prefix, name, context);
  if (namespaceURI === XMLNS_NAMESPACE)
    xpathError(XPathErrorCode.RESERVED_NAMESPACE, 'No name can be in the xmlns namespace', name, context.text);
  return { namespaceURI, localName, prefix };
}

/** Resolves an element or type name: unprefixed, it takes the default element namespace. */
export function resolveElementName(name: UnresolvedName, context: NamespaceContext): ResolvedName {
  return resolve(name, context, context.defaultElementNamespace);
}

/** Resolves an attribute or variable name: unprefixed, it is in no namespace. */
export function resolvePlainName(name: UnresolvedName, context: NamespaceContext): ResolvedName {
  return resolve(name, context, '');
}

/** Resolves a function name: unprefixed, it is in the standard function namespace. */
export function resolveFunctionName(name: UnresolvedName, context: NamespaceContext): ResolvedName {
  return resolve(name, context, FN_NAMESPACE);
}
