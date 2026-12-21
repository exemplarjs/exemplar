import type { ExpandedName } from '@exemplarjs/xdm';
import { QName } from '@exemplarjs/xml';
import { splitEQName } from '@/static/name-resolution';
import { ERROR_NAMESPACE, expandedKey } from '@/static/static-context';

/** An error code as `XPathException.code` holds it: a standard code by its local name, any other as `Q{uri}local`. */
export function errorCodeOf(name: ExpandedName): string {
  return name.namespaceURI === ERROR_NAMESPACE ? name.localName : expandedKey(name);
}

/** An error code as a name, the inverse of `errorCodeOf`: a standard code is in the error namespace, any other as written. */
export function errorNameOf(code: string): QName {
  const eqName = splitEQName(code);
  return eqName?.uri === undefined ? new QName(ERROR_NAMESPACE, code, 'err') : new QName(eqName.uri, eqName.localName);
}
