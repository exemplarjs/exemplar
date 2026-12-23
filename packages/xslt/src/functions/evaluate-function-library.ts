import {
  expandedKey,
  FN_NAMESPACE,
  type FunctionDefinition,
  FunctionLibrary,
  functionLibrary,
  hasNamedFunction,
} from '@exemplarjs/xpath/internal';
import type { Visibility } from '@/compile/visibility';
import { componentId } from '@/runtime/names';

/** Whether a function of the standard namespace is one only XSLT has, which XPath does not; of any arity when none is given. */
export function isXsltOnly(namespaceURI: string, localName: string, arity?: number): boolean {
  return namespaceURI === FN_NAMESPACE && !hasNamedFunction(namespaceURI, localName, arity, functionLibrary());
}

/**
 * The functions an expression `xsl:evaluate` evaluates can call (§10.4.1): the package's, less private ones and
 * those of the standard namespace XPath does not have, which are XSLT's own; not the overrides of a package that
 * uses it, as for any dynamic reference (§3.5.3.6). Only `find` is filtered: nothing asks it `hasName`.
 */
export class EvaluateFunctionLibrary extends FunctionLibrary {
  readonly #visibilities: ReadonlyMap<string, Visibility>;

  constructor(packageFunctions: FunctionLibrary, visibilities: ReadonlyMap<string, Visibility>) {
    super(packageFunctions.missingFunctionHint, packageFunctions);
    this.#visibilities = visibilities;
  }

  override find(namespaceURI: string, localName: string, arity: number): FunctionDefinition | undefined {
    if (isXsltOnly(namespaceURI, localName, arity)) return undefined;
    const id = componentId('function', expandedKey({ namespaceURI, localName }), arity);
    return this.#visibilities.get(id) === 'private' ? undefined : super.find(namespaceURI, localName, arity);
  }
}
