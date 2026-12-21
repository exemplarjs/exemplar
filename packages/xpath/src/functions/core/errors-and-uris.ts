import { EMPTY_SEQUENCE } from '@exemplarjs/xdm';
import type { QName } from '@exemplarjs/xml';
import { absoluteURI, parseURI } from '@exemplarjs/xml/internal';
import { errorCodeOf } from '@/api/error-codes';
import { dynamicError, XPathErrorCode } from '@/api/xpath-exception';
import type { FunctionDefinition } from '@/functions/function-library';
import { defineFunction, definePreparedPlainFunction } from '@/functions/signatures';
import { anyURIResult, optionalAtomic, optionalString } from './values.ts';

/**
 * `fn:resolve-uri`: a relative URI resolved against a base, an absolute one as it is; FORG0002
 * for an invalid URI or base, or a base with a fragment; FONS0005 for no base.
 */
function resolveUri(relative: string, base: string | undefined): string {
  // A URI reference has one fragment at most.
  if (relative.indexOf('#') !== relative.lastIndexOf('#'))
    return dynamicError(XPathErrorCode.INVALID_URI, `"${relative}" is not a URI`);
  const uri = absoluteURI(relative, base);
  if (uri !== undefined) return uri;
  if (parseURI(relative) === undefined) return dynamicError(XPathErrorCode.INVALID_URI, `"${relative}" is not a URI`);
  if (base === undefined) return dynamicError(XPathErrorCode.NO_BASE_URI, 'There is no base URI to resolve against');
  return dynamicError(XPathErrorCode.INVALID_URI, `"${base}" is not an absolute URI without a fragment`);
}

/** `fn:error` and `fn:trace` (F&O §3), and `fn:resolve-uri` (§6.1). */
export const ERROR_AND_URI_FUNCTIONS: readonly FunctionDefinition[] = [
  defineFunction(
    'fn:error($code? as xs:QName?, $description? as xs:string, $error-object? as item()*) as none',
    ([code, description, value]) => {
      const name = optionalAtomic(code)?.value as QName | undefined;
      const message = optionalString(description) ?? 'An error was raised by fn:error()';
      return dynamicError(name === undefined ? XPathErrorCode.USER_ERROR : errorCodeOf(name), message, value);
    }
  ),
  {
    ...defineFunction(
      'fn:trace($value as item()*, $label? as xs:string) as item()*',
      ([value = EMPTY_SEQUENCE, label], context) => {
        context.environment.trace({ value, label: optionalString(label) });
        return value;
      }
    ),
    preventsCaching: true,
  },
  // The static base URI is the base when none is given.
  definePreparedPlainFunction(
    'fn:resolve-uri($relative as xs:string?, $base? as xs:string) as xs:anyURI?',
    ({ baseURI }) =>
      (_, relative?: string, base = baseURI) =>
        relative === undefined ? EMPTY_SEQUENCE : anyURIResult(resolveUri(relative, base))
  ),
];
