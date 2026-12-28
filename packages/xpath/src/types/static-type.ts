import { type AtomicType, isNumericType, NodeKind, Occurrence, XS } from '@exemplarjs/xdm';
import type { SequenceTypeMatcher } from '@/static/matchers';

/** How many items a value may hold: exactly one, at most one, or any number. */
export type Cardinality = 'one' | 'optional' | 'many';

/**
 * What is known of an expression's value before it runs: the kind of its items and how many there
 * may be. It is a bound, never a guess: a value the compiler knows nothing of is any items.
 *
 * ```ts
 * build(parseXPath('count(//book)'), context).type; // { items: 'atomic', cardinality: 'one', atomicType: XS.integer }
 * ```
 */
export interface StaticType {
  /** Whether every item is a node, every item an atomic value, or neither is known. */
  readonly items: 'nodes' | 'atomic' | 'any';
  readonly cardinality: Cardinality;
  /** The type every atomic item has, when it is known. */
  readonly atomicType?: AtomicType;
  /** Whether the items are known to be nodes in document order, each once, as a step gives them from one node. */
  readonly isOrdered?: boolean;
  /** The kind every node has, when it is known, as `@id` gives attributes and `para` elements. */
  readonly nodeKind?: NodeKind;
  /** Whether every item is a map or an array, which a dynamic call looks a key up in rather than calls. */
  readonly isMapOrArray?: boolean;
}

/** Static types the compiler gives expressions without working them out. */
export const StaticTypes = {
  /** A value the compiler knows nothing of. */
  ANY_ITEMS: { items: 'any', cardinality: 'many' },
  /** Exactly one item of which no more is known, as a function item is. */
  ONE_ITEM: { items: 'any', cardinality: 'one' },
  /** Exactly one map or array. */
  ONE_MAP_OR_ARRAY: { items: 'any', cardinality: 'one', isMapOrArray: true },
  /** Any number of nodes. */
  NODES: { items: 'nodes', cardinality: 'many' },
  /** Any number of nodes, in document order, each once. */
  ORDERED_NODES: { items: 'nodes', cardinality: 'many', isOrdered: true },
  /** Exactly one node. */
  ONE_NODE: { items: 'nodes', cardinality: 'one' },
  /** Exactly one document node, as a temporary tree is. */
  ONE_DOCUMENT: { items: 'nodes', cardinality: 'one', nodeKind: NodeKind.DOCUMENT },
  /** Exactly one atomic value, of a type not known. */
  ONE_ATOMIC: { items: 'atomic', cardinality: 'one' },
  /** Exactly one `xs:boolean`. */
  ONE_BOOLEAN: { items: 'atomic', cardinality: 'one', atomicType: XS.boolean },
  /** At most one `xs:boolean`. */
  OPTIONAL_BOOLEAN: { items: 'atomic', cardinality: 'optional', atomicType: XS.boolean },
  /** Exactly one `xs:string`. */
  ONE_STRING: { items: 'atomic', cardinality: 'one', atomicType: XS.string },
  /** Any number of `xs:string`. */
  STRINGS: { items: 'atomic', cardinality: 'many', atomicType: XS.string },
  /** Exactly one `xs:integer`. */
  ONE_INTEGER: { items: 'atomic', cardinality: 'one', atomicType: XS.integer },
  /** Any number of `xs:integer`. */
  INTEGERS: { items: 'atomic', cardinality: 'many', atomicType: XS.integer },
} as const satisfies Record<string, StaticType>;

/** So many nodes, of a kind when it is known. */
export function nodesOfKind(cardinality: Cardinality, nodeKind: NodeKind | undefined): StaticType {
  return nodeKind === undefined ? { items: 'nodes', cardinality } : { items: 'nodes', cardinality, nodeKind };
}

/** A type with another cardinality. */
export function withCardinality(type: StaticType, cardinality: Cardinality): StaticType {
  return type.cardinality === cardinality ? type : { ...type, cardinality };
}

/** The type of a loop's value, given its body's: nodes in document order in each turn may not be so once joined. */
export function typeOfLoop(body: StaticType): StaticType {
  return body.isOrdered === true ? nodesOfKind('many', body.nodeKind) : withCardinality(body, 'many');
}

/** The type of a value that is of one type or of another, as the two branches of `if` give. */
export function unionOfTypes(first: StaticType, second: StaticType): StaticType {
  const items = first.items === second.items ? first.items : 'any';
  let cardinality: Cardinality = 'many';
  if (first.cardinality === second.cardinality) cardinality = first.cardinality;
  else if (first.cardinality !== 'many' && second.cardinality !== 'many') cardinality = 'optional';
  const sameAtomic = first.atomicType !== undefined && first.atomicType === second.atomicType;
  if (sameAtomic) return { items, cardinality, atomicType: first.atomicType };
  const sameKind = items === 'nodes' && first.nodeKind === second.nodeKind;
  return sameKind ? nodesOfKind(cardinality, first.nodeKind) : { items, cardinality };
}

/** How many items a declared occurrence allows. */
function cardinalityOf(occurrence: Occurrence): Cardinality {
  if (occurrence === Occurrence.EXACTLY_ONE) return 'one';
  return occurrence === Occurrence.ZERO_OR_ONE ? 'optional' : 'many';
}

/** A declared sequence type, such as a function's result or a variable's `as`, as a static type; any items for none. */
export function typeOfSequenceType(declared: SequenceTypeMatcher | undefined): StaticType {
  if (declared === undefined) return StaticTypes.ANY_ITEMS;
  const cardinality = cardinalityOf(declared.occurrence);
  const shape = declared.itemType.shape;
  if (shape.kind === 'node') return nodesOfKind(cardinality, shape.nodeKind);
  if (shape.kind === 'atomic') return { items: 'atomic', cardinality, atomicType: shape.type };
  if (shape.kind === 'numeric') return { items: 'atomic', cardinality };
  if (shape.kind === 'map' || shape.kind === 'array')
    return cardinality === 'one' ? StaticTypes.ONE_MAP_OR_ARRAY : { items: 'any', cardinality, isMapOrArray: true };
  return { items: 'any', cardinality };
}

/** Whether a value of a type may be one number, which a predicate reads as a position. */
export function mayBeNumeric({ items, atomicType }: StaticType): boolean {
  if (items === 'nodes') return false;
  if (items === 'any' || atomicType === undefined) return true;
  return isNumericType(atomicType) || atomicType === XS.anyAtomicType;
}
