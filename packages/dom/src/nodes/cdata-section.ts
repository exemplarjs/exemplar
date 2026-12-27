import { NodeCode } from '@exemplarjs/xml/internal/constants';
import type { Document } from './document.ts';
import type { Node } from './node.ts';
import { Text } from './text.ts';

/** A CDATA section. */
export class CDATASection extends Text {
  override get nodeType(): number {
    return NodeCode.CDATA_SECTION_NODE;
  }

  override get nodeName(): string {
    return '#cdata-section';
  }

  override _shallow(owner: Document): Node {
    return new CDATASection(owner, this._data);
  }
}
