import { NodeCode } from '@exemplarjs/xml/internal/constants';
import type { Document } from './document.ts';
import { Node } from './node.ts';

/** A document fragment. */
export class DocumentFragment extends Node {
  constructor(owner: Document | null) {
    super(owner);
    this._holdsChildren();
  }

  get nodeType(): number {
    return NodeCode.DOCUMENT_FRAGMENT_NODE;
  }

  get nodeName(): string {
    return '#document-fragment';
  }

  _shallow(owner: Document): Node {
    return new DocumentFragment(owner);
  }
}
