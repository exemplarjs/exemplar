import { type FunctionDefinition, FunctionLibrary } from '@exemplarjs/xpath/internal';
import { isXsltOnly } from '@/functions/evaluate-function-library';

/** The functions only XSLT has that a static expression can call (§9.7). */
// oxfmt-ignore
const STATIC_XSLT_FUNCTIONS: ReadonlySet<string> = new Set(['element-available', 'function-available', 'type-available',
  'available-system-properties', 'system-property']);

/** Whether a static expression lacks a function XSLT has, of any arity when none is given. */
function isHidden(namespaceURI: string, localName: string, arity?: number): boolean {
  return !STATIC_XSLT_FUNCTIONS.has(localName) && isXsltOnly(namespaceURI, localName, arity);
}

/**
 * The functions a static expression can call and look up (§9.7): XPath's, five of XSLT's, and the processor's own, but
 * none a stylesheet declares; `builtIns` are the functions every stylesheet has. A call to another raises XPST0017.
 */
export class StaticFunctionLibrary extends FunctionLibrary {
  constructor(builtIns: FunctionLibrary) {
    const missingFunctionHint = (namespaceURI: string, localName: string): string | undefined =>
      builtIns.hasName(namespaceURI, localName) && isHidden(namespaceURI, localName)
        ? 'a static expression cannot call it'
        : builtIns.missingFunctionHint(namespaceURI, localName);
    super(missingFunctionHint, builtIns);
  }

  override hasName(namespaceURI: string, localName: string): boolean {
    return !isHidden(namespaceURI, localName) && super.hasName(namespaceURI, localName);
  }

  override find(namespaceURI: string, localName: string, arity: number): FunctionDefinition | undefined {
    return isHidden(namespaceURI, localName, arity) ? undefined : super.find(namespaceURI, localName, arity);
  }
}
