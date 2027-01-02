import type { ExternalEntity } from '@/entities/entity-stack';

/**
 * Which external entity each open element of a tree being built is in. A node in another entity than its
 * parent is at the top of that one, whose URI is its base (XML Base §4.2).
 */
export class EntityScope<Element> {
  /** The entity the innermost open element is in; undefined in the document's own text. */
  #entity: ExternalEntity | undefined;
  /** The open elements at the top of an entity, each with the one its parent is in. */
  readonly #entered: { readonly element: Element; readonly outer: ExternalEntity | undefined }[] = [];

  /** Starts in the entity the document is read from, as when an element in one is read on its own. */
  constructor(entity: ExternalEntity | undefined) {
    this.#entity = entity;
  }

  /** The base URI a node in `entity` has from it; undefined when its parent is in the same one. */
  entityBaseIn(entity: ExternalEntity | undefined): string | undefined {
    return entity === this.#entity ? undefined : entity?.uri;
  }

  /** Enters an element in `entity`; returns the base URI it has from it, as `entityBaseIn` does. */
  enter(element: Element, entity: ExternalEntity | undefined): string | undefined {
    if (entity === this.#entity) return undefined;
    this.#entered.push({ element, outer: this.#entity });
    this.#entity = entity;
    return entity?.uri;
  }

  /** Leaves an element; returns whether it was the innermost at the top of an entity. */
  leave(element: Element): boolean {
    if (this.#entered.at(-1)?.element !== element) return false;
    this.#entity = this.#entered.pop()?.outer;
    return true;
  }
}
