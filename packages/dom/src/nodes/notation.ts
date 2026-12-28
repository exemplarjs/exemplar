import { NodeCode } from '@exemplarjs/xml/internal/constants';
import { Declared } from './declared.ts';
import type { Document } from './document.ts';
import { holdsNoChildren, type Node } from './node.ts';

/** A notation the DTD declares. */
export class Notation extends Declared {
  get nodeType(): number {
    return NodeCode.NOTATION_NODE;
  }

  override get textContent(): string | null {
    return null;
  }

  override set textContent(_text: string | null) {
    // Setting it has no effect where it is null (DOM Level 3).
  }

  _shallow(owner: Document): Node {
    return new Notation(owner, this.nodeName, this.publicId, this.systemId);
  }
}

holdsNoChildren(Notation);
