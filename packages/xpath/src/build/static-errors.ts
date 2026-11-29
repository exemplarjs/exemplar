import { XPathErrorCode, xpathError } from '@/api/xpath-exception';
import { resolveFunctionName } from '@/static/name-resolution';
import type { StaticContext } from '@/static/static-context';
import { printName } from '@/static/type-text';
import type { Span, UnresolvedName } from '@/syntax/syntax-tree';

/** Raises XPST0008 for a variable that is not in scope. */
export function undeclaredVariable(name: UnresolvedName, at: Span, context: StaticContext): never {
  return xpathError(
    XPathErrorCode.UNDECLARED_NAME,
    `The variable $${name.localName} is not declared`,
    at,
    context.text
  );
}

/** Raises XPST0017 for a name and arity that no function has. */
export function unknownFunction(name: UnresolvedName, arity: number, context: StaticContext): never {
  const resolved = resolveFunctionName(name, context);
  const explanation = context.functions.explainMissing(resolved.namespaceURI, resolved.localName);
  const message = `There is no function ${printName(name)}#${arity}`;
  return xpathError(
    XPathErrorCode.UNKNOWN_FUNCTION,
    explanation === undefined ? message : `${message}: ${explanation}`,
    name,
    context.text
  );
}
