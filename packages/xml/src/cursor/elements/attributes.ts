import type { AttributeType } from '@/dtd/declarations';

/**
 * A start tag's attributes as strings, with those the DTD defaults added after them. The reader
 * uses it for an element the DTD declares attributes for, or whose values refer to entities, and
 * reads straight from the buffer otherwise (see `AttributeCollector`).
 *
 * The attributes are kept in parallel arrays, one entry per attribute, so the list can be reused
 * for every start tag without allocating. Only the first `count` entries are current.
 */
export class AttributeList {
  /** Each attribute's qualified name, as written. */
  readonly names: string[] = [];
  /** Each attribute's value, normalized for its type. */
  readonly values: string[] = [];
  /** Each attribute's type, as the DTD declares it; CDATA when it doesn't. */
  readonly types: AttributeType[] = [];
  /** Whether each attribute was in the start tag rather than defaulted from the DTD. */
  readonly isSpecified: boolean[] = [];
  /** Whether normalizing for the declared type changed the value, which the standalone validity constraint asks about. */
  readonly changedByNormalizing: boolean[] = [];
  /** How many attributes the list holds now; 0 empties it for the next start tag. */
  count = 0;

  /** Adds one attribute. */
  add(name: string, value: string, type: AttributeType, isSpecified: boolean, changedByNormalizing = false): void {
    const i = this.count++;
    this.names[i] = name;
    this.values[i] = value;
    this.types[i] = type;
    this.isSpecified[i] = isSpecified;
    this.changedByNormalizing[i] = changedByNormalizing;
  }

  /** The index of the attribute with a qualified name, or -1. */
  indexOf(name: string): number {
    const attributeIndex = this.names.indexOf(name);
    // A name past the count is an earlier start tag's.
    return attributeIndex < this.count ? attributeIndex : -1;
  }
}
