/** An entity being expanded: the node its content goes into, and whether it was read from its own URI. */
interface OpenEntity {
  readonly parent: number;
  readonly external: boolean;
}

/**
 * The entities being expanded as a tree is built, innermost last, and the names of the external ones.
 * A node at the top of an external entity, directly or through internal ones, takes the entity's URI
 * as its base URI, as XDM says.
 */
export class OpenEntities {
  readonly #entities: OpenEntity[] = [];
  /** The names of the external parsed entities the DTD declares. */
  readonly #externalNames = new Set<string>();

  /** Notes an external parsed entity the DTD declares. */
  declareExternal(name: string): void {
    this.#externalNames.add(name);
  }

  /** Notes an entity's expansion starting, its content going into `parent`. */
  start(name: string, parent: number): void {
    this.#entities.push({ parent, external: this.#externalNames.has(name) });
  }

  /** Notes the innermost expansion ending. */
  end(): void {
    this.#entities.pop();
  }

  /** Whether a node added to `parent` sits at the top of an external entity, directly or through internal ones. */
  atTopOfExternal(parent: number): boolean {
    const entities = this.#entities;
    for (let i = entities.length - 1; i >= 0 && (entities[i] as OpenEntity).parent === parent; i--) {
      if ((entities[i] as OpenEntity).external) return true;
    }
    return false;
  }
}
