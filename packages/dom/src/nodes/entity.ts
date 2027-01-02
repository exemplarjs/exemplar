import { NodeCode } from '@exemplarjs/xml/internal/constants';
import { Declared } from './declared.ts';
import type { Document } from './document.ts';
import type { Node } from './node.ts';

/** An entity the DTD declares. */
export class Entity extends Declared {
  readonly notationName: string | null;
  /** @internal */ _inputEncoding: string | null = null;
  /** @internal */ _xmlEncoding: string | null = null;
  /** @internal */ _xmlVersion: string | null = null;

  constructor(
    owner: Document | null,
    name: string,
    publicId: string | null,
    systemId: string | null,
    notationName: string | null
  ) {
    super(owner, name, publicId, systemId);
    this._holdsChildren();
    this.notationName = notationName;
  }

  get nodeType(): number {
    return NodeCode.ENTITY_NODE;
  }

  get inputEncoding(): string | null {
    return this._inputEncoding;
  }

  get xmlEncoding(): string | null {
    return this._xmlEncoding;
  }

  get xmlVersion(): string | null {
    return this._xmlVersion;
  }

  _shallow(owner: Document): Node {
    return new Entity(owner, this.nodeName, this.publicId, this.systemId, this.notationName);
  }

  /** A copy, read-only as every entity is, as in Xerces. @internal */
  override _clone(owner: Document, deep: boolean): Node {
    const copy = super._clone(owner, deep) as Entity;
    copy._inputEncoding = this._inputEncoding;
    copy._xmlEncoding = this._xmlEncoding;
    copy._xmlVersion = this._xmlVersion;
    copy._setReadonly(true);
    return copy;
  }
}
