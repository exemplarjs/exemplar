import { NodeCode } from '@exemplarjs/xml/internal/constants';
import { CharacterData } from './character-data.ts';
import type { Document } from './document.ts';
import type { Node } from './node.ts';

/** A comment. */
export class Comment extends CharacterData {
  get nodeType(): number {
    return NodeCode.COMMENT_NODE;
  }

  get nodeName(): string {
    return '#comment';
  }

  _shallow(owner: Document): Node {
    return new Comment(owner, this._data);
  }
}
