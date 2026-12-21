import {
  type AtomicType,
  derivesFrom,
  isArray,
  isAtomicValue,
  isMap,
  type NodeKind,
  Occurrence,
  type XdmFunction,
  type XdmItem,
  type XdmValue,
  XS,
} from '@exemplarjs/xdm';
import { countAllowed } from '@exemplarjs/xdm/internal';

/** A function's types: those of its parameters, in order, and of its result. */
export interface FunctionSignature {
  readonly parameterTypes: readonly SequenceTypeMatcher[];
  readonly returnType: SequenceTypeMatcher;
}

/**
 * What an item type allows, as a structure that subtyping can compare: any item, an atomic or
 * numeric type, nothing, a node test, or a function, map or array test with its parts when typed.
 */
export type ItemShape =
  | { readonly kind: 'any-item' | 'numeric' }
  /** No item: of `xs:error`, a union of no types, to which values are still atomized, or of a test nothing can pass. */
  | { readonly kind: 'nothing'; readonly atomic: boolean }
  | { readonly kind: 'atomic'; readonly type: AtomicType }
  | {
      readonly kind: 'node';
      /** The node kind, undefined for `node()`. */
      readonly nodeKind: NodeKind | undefined;
      /** The name an element or attribute must have, as an expanded key, or undefined for any. */
      readonly name?: string | undefined;
      /** The schema type an element or attribute test names, such as `anyType`, or undefined for other kinds. */
      readonly typeName?: string;
      /** Whether an element test allows nilled elements, as `element(a, xs:anyType?)` does. */
      readonly nillable?: boolean;
      /** The target a processing instruction must have, or undefined for any. */
      readonly target?: string | undefined;
      /** The test a document's element must pass, or undefined for any document. */
      readonly element?: ItemMatcher;
    }
  | { readonly kind: 'function'; readonly signature: FunctionSignature | undefined }
  | {
      readonly kind: 'map';
      readonly keyType: ItemMatcher | undefined;
      readonly valueType: SequenceTypeMatcher | undefined;
    }
  | { readonly kind: 'array'; readonly memberType: SequenceTypeMatcher | undefined };

/** The shape of a node test. */
export type NodeShape = Extract<ItemShape, { kind: 'node' }>;

/** An item type, compiled to a test of items. */
export interface ItemMatcher {
  /** The type as XPath writes it, for messages. */
  readonly text: string;
  readonly shape: ItemShape;

  matches(item: XdmItem): boolean;
}

/** A sequence type, compiled to a test of values. */
export interface SequenceTypeMatcher {
  readonly text: string;
  /** The item type, which matches no item for `empty-sequence()`. */
  readonly itemType: ItemMatcher;
  readonly occurrence: Occurrence;

  matches(value: XdmValue): boolean;
}

/** What an item matcher tests, before its text is added. */
type ItemTest = Omit<ItemMatcher, 'text'>;

/** A sequence type of an item type and an occurrence indicator. */
export function sequenceMatcher(itemType: ItemMatcher, occurrence: Occurrence): SequenceTypeMatcher {
  // Any item matches `item()`, so only the count needs testing.
  const anyItem = itemType.shape.kind === 'any-item';
  return {
    text: `${itemType.text}${occurrence}`,
    itemType,
    occurrence,
    matches: anyItem
      ? (value) => countAllowed(value.length, occurrence)
      : (value) => countAllowed(value.length, occurrence) && everyItemMatches(value, itemType),
  };
}

/** Whether every item of a value matches an item type; an indexed loop, as this runs on every typed call. */
function everyItemMatches(value: XdmValue, itemType: ItemMatcher): boolean {
  for (let index = 0; index < value.length; index++) if (!itemType.matches(value.at(index) as XdmItem)) return false;
  return true;
}

/** An atomic type as an item type. */
export function atomicItemType(type: AtomicType): ItemMatcher {
  return {
    text: type.toString(),
    shape: { kind: 'atomic', type },
    matches: (item) => isAtomicValue(item) && derivesFrom(item.type, type),
  };
}

/** Whether values given for an item type are atomized: for an atomic type, `xs:numeric` or `xs:error`. */
export function isAtomized(shape: ItemShape): boolean {
  return shape.kind === 'atomic' || shape.kind === 'numeric' || (shape.kind === 'nothing' && shape.atomic);
}

/** The atomic type of an item type, or undefined when it is not one. */
export function atomicTypeOf(itemType: ItemMatcher | undefined): AtomicType | undefined {
  return itemType?.shape.kind === 'atomic' ? itemType.shape.type : undefined;
}

/** Item types the compiler uses without parsing them. */
export const ItemTypes: { readonly ANY: ItemMatcher; readonly NOTHING: ItemTest; readonly ERROR: ItemTest } = {
  /** `item()`. */
  ANY: { text: 'item()', shape: { kind: 'any-item' }, matches: () => true },
  /** The test no item passes, for types no value of this processor can have. */
  NOTHING: { shape: { kind: 'nothing', atomic: false }, matches: () => false },
  /** `xs:error`'s test, which no item passes either, but to which values are atomized first. */
  ERROR: { shape: { kind: 'nothing', atomic: true }, matches: () => false },
};

/** Sequence types the compiler uses without parsing them. */
export const SequenceTypes = {
  /** `empty-sequence()`. */
  EMPTY: {
    ...sequenceMatcher({ text: 'none', ...ItemTypes.NOTHING }, Occurrence.ZERO_OR_ONE),
    text: 'empty-sequence()',
  },
  /** `item()*`, any value. */
  ANY_ITEMS: sequenceMatcher(ItemTypes.ANY, Occurrence.ZERO_OR_MORE),
  /** `none`, the result type of a function that never returns, such as `fn:error`: a subtype of every type. */
  NONE: sequenceMatcher({ text: 'none', ...ItemTypes.NOTHING }, Occurrence.EXACTLY_ONE),
  /** `xs:anyAtomicType`. */
  ONE_ATOMIC: sequenceMatcher(atomicItemType(XS.anyAtomicType), Occurrence.EXACTLY_ONE),
  /** `xs:boolean`. */
  ONE_BOOLEAN: sequenceMatcher(atomicItemType(XS.boolean), Occurrence.EXACTLY_ONE),
  /** `xs:string`. */
  ONE_STRING: sequenceMatcher(atomicItemType(XS.string), Occurrence.EXACTLY_ONE),
  /** `xs:integer`. */
  ONE_INTEGER: sequenceMatcher(atomicItemType(XS.integer), Occurrence.EXACTLY_ONE),
} as const satisfies Record<string, SequenceTypeMatcher>;

/** A map's signature as a function, `function(xs:anyAtomicType) as item()*`, and an array's, `function(xs:integer) as item()*`. */
export const MAP_SIGNATURE: FunctionSignature = {
  parameterTypes: [SequenceTypes.ONE_ATOMIC],
  returnType: SequenceTypes.ANY_ITEMS,
};
export const ARRAY_SIGNATURE: FunctionSignature = {
  parameterTypes: [SequenceTypes.ONE_INTEGER],
  returnType: SequenceTypes.ANY_ITEMS,
};

/** A function item whose signature it holds itself, as every function item but maps and arrays does. */
export interface SignedFunction extends XdmFunction {
  readonly signature: FunctionSignature;
}

/** A function item's signature: a map's and an array's as XPath gives them, any other its own. */
export function signatureOf(item: XdmFunction): FunctionSignature {
  if (isMap(item)) return MAP_SIGNATURE;
  if (isArray(item)) return ARRAY_SIGNATURE;
  return (item as SignedFunction).signature;
}
