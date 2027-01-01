import { NodeCode } from '@exemplarjs/xml/internal/constants';
import type { Document } from './document.ts';
import { Node } from './node.ts';

/** A reference to an entity; its children are the entity's, and read-only. */
export class EntityReference extends Node {
  readonly #name: string;
  /** Whether the entity is an included document's, which this document does not have. @internal */
  _isIncluded = false;

  constructor(owner: Document | null, name: string) {
    super(owner);
    this._holdsChildren();
    this.#name = name;
  }

  get nodeType(): number {
    return NodeCode.ENTITY_REFERENCE_NODE;
  }

  get nodeName(): string {
    return this.#name;
  }

  /** The base URI of the entity it refers to; null when this document has none. */
  override get baseURI(): string | null {
    if (this._isIncluded) return null;
    return this._owner?.doctype?.entities.getNamedItem(this.#name)?.baseURI ?? null;
  }

  _shallow(owner: Document): Node {
    const copy = new EntityReference(owner, this.#name);
    copy._isIncluded = this._isIncluded;
    return copy;
  }

  /** A copy that always has the content, read-only. @internal */
  override _clone(owner: Document, _deep: boolean): Node {
    const copy = super._clone(owner, true);
    copy._setReadonly(true);
    return copy;
  }
}
