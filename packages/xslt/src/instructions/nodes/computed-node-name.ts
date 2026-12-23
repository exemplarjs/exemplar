import type { Location } from '@exemplarjs/xml';
import { splitLexicalQName, localPartOf, trimWhitespace, XMLNS_NAMESPACE } from '@exemplarjs/xml/internal';
import type { EvaluationContext } from '@exemplarjs/xpath/internal';
import { dynamicError } from '@/errors';
import { AttributeReader } from '@/runtime/expressions/attribute-values';
import { type NameErrors, qualifiedName, resolveName } from '@/runtime/names';

/** A node's name as written in the result, and its namespace. */
export interface NodeName {
  readonly name: string;
  readonly uri: string;
}

/** The errors for a name `xsl:element` or `xsl:attribute` computes, and for one in the namespace of `xmlns`. */
export type NodeNameErrors = NameErrors & { readonly reserved: string };

/**
 * What resolves the name of the node `xsl:element` constructs, from its `name` and `namespace`: in the namespaces
 * where it is written, an unprefixed name in `defaultNamespace`, raising `codes` at `location`.
 */
export class NodeNameReader extends AttributeReader<NodeName> {
  readonly evaluationContext: EvaluationContext;
  readonly defaultNamespace: string;
  readonly codes: NodeNameErrors;
  readonly location: Location | undefined;

  constructor(
    evaluationContext: EvaluationContext,
    defaultNamespace: string,
    codes: NodeNameErrors,
    location: Location | undefined
  ) {
    super();
    this.evaluationContext = evaluationContext;
    this.defaultNamespace = defaultNamespace;
    this.codes = codes;
    this.location = location;
  }

  /** The node name `name` and `namespace` give: in the namespace when one is given, else resolved in scope. */
  read(name: string, namespace: string | undefined): NodeName {
    const trimmed = trimWhitespace(name);
    const { codes } = this;
    if (namespace !== undefined) {
      if (splitLexicalQName(trimmed) === undefined) dynamicError(codes.invalid, `"${trimmed}" is not a name`);
      if (namespace === XMLNS_NAMESPACE) dynamicError(codes.reserved, `A name cannot be in the namespace ${namespace}`);
      // A name in no namespace has no prefix, whatever one it was written with.
      return { name: namespace === '' ? localPartOf(trimmed) : trimmed, uri: namespace };
    }
    const { namespaces } = this.evaluationContext;
    const resolved = resolveName(trimmed, namespaces, this.defaultNamespace, codes, this.location, 'name');
    return { name: qualifiedName(resolved), uri: resolved.namespaceURI };
  }
}
