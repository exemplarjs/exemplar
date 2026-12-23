import { NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { EvaluationContext } from '@exemplarjs/xpath/internal';
import { namespacesOf } from '@/runtime/names';
import { standardAttribute } from '@/stylesheet/syntax';

/**
 * What an element of the stylesheet gives the expressions written on it: its namespaces, the default namespace of
 * element names, and its effective version, each its parent's unless it sets its own, so none is looked for outside
 * it. The compiler fills in the evaluation context, with the default collation, when first asked for it.
 */
export class ElementContext {
  readonly element: XdmNode;
  readonly parent: ElementContext | undefined;
  /** The namespaces in scope, by prefix; the default namespace, when there is one, under `''`. */
  readonly namespaces: ReadonlyMap<string, string>;
  /** What the nearest `xpath-default-namespace` says, `''` without one. */
  readonly defaultElementNamespace: string;
  /** The nearest `version` as a number, NaN without one. */
  readonly version: number;
  /** What the functions its expressions prepare read as they run; its parent's when it changes nothing in it. */
  evaluationContext: EvaluationContext | undefined;

  constructor(element: XdmNode, parent: ElementContext | undefined) {
    this.element = element;
    this.parent = parent;
    const { tree, index } = element;
    // An element that declares no namespace has those of the element it is in.
    this.namespaces =
      parent !== undefined && tree.namespaceOwners[tree.firstDeclaration(index)] !== index
        ? parent.namespaces
        : namespacesOf(element);
    this.defaultElementNamespace =
      standardAttribute(element, 'xpath-default-namespace') ?? parent?.defaultElementNamespace ?? '';
    const version = standardAttribute(element, 'version');
    this.version = version === undefined ? (parent?.version ?? Number.NaN) : Number(version);
  }

  /** The context of an element, made from its parent's, the parent's made first when it is an element. */
  static of(element: XdmNode, contextsByIndex: (ElementContext | undefined)[]): ElementContext {
    const existing = contextsByIndex[element.index];
    if (existing !== undefined) return existing;
    const { parent } = element;
    const parentContext = parent?.kind === NodeKind.ELEMENT ? ElementContext.of(parent, contextsByIndex) : undefined;
    const context = new ElementContext(element, parentContext);
    contextsByIndex[element.index] = context;
    return context;
  }
}
