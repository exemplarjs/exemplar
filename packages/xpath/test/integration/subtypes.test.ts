import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';

/** Each item type and the types right above it, by the rules of XPath §2.5.6.2. */
const SUPERTYPES: Readonly<Record<string, readonly string[]>> = {
  'item()': [],
  // Atomic types.
  'xs:anyAtomicType': ['item()'],
  'xs:numeric': ['xs:anyAtomicType'],
  'xs:decimal': ['xs:numeric'],
  'xs:integer': ['xs:decimal'],
  'xs:short': ['xs:integer'],
  'xs:double': ['xs:numeric'],
  'xs:string': ['xs:anyAtomicType'],
  'xs:token': ['xs:string'],
  'xs:untypedAtomic': ['xs:anyAtomicType'],
  // Nodes.
  'node()': ['item()'],
  'text()': ['node()'],
  'comment()': ['node()'],
  'namespace-node()': ['node()'],
  'processing-instruction()': ['node()'],
  'processing-instruction(p)': ['processing-instruction()'],
  'processing-instruction(q)': ['processing-instruction()'],
  'document-node()': ['node()'],
  'document-node(element(a))': ['document-node()'],
  'document-node(element(b))': ['document-node()'],
  'document-node(element(a, xs:untyped))': ['document-node(element(a))'],
  'element()': ['node()'],
  'element(a)': ['element()'],
  'element(b)': ['element()'],
  'element(*, xs:untyped?)': ['element()'],
  'element(*, xs:untyped)': ['element(*, xs:untyped?)'],
  'element(a, xs:untyped?)': ['element(a)', 'element(*, xs:untyped?)'],
  'element(a, xs:untyped)': ['element(a, xs:untyped?)', 'element(*, xs:untyped)'],
  'attribute()': ['node()'],
  'attribute(a)': ['attribute()'],
  'attribute(b)': ['attribute()'],
  'attribute(*, xs:anySimpleType)': ['attribute()'],
  'attribute(a, xs:anySimpleType)': ['attribute(a)', 'attribute(*, xs:anySimpleType)'],
  'attribute(*, xs:untypedAtomic)': ['attribute(*, xs:anySimpleType)'],
  'attribute(a, xs:untypedAtomic)': ['attribute(a, xs:anySimpleType)', 'attribute(*, xs:untypedAtomic)'],
  // Functions: one that takes more and gives less is under one that takes less and gives more.
  'function(*)': ['item()'],
  'function() as item()*': ['function(*)'],
  'function() as xs:integer': ['function() as item()*'],
  'function(xs:integer) as item()*': ['function(*)'],
  'function(xs:integer) as xs:integer?': ['function(xs:integer) as item()*'],
  'function(xs:integer) as xs:integer': ['function(xs:integer) as xs:integer?'],
  'function(xs:anyAtomicType) as item()*': ['function(xs:integer) as item()*'],
  'function(xs:anyAtomicType) as xs:integer*': ['function(xs:anyAtomicType) as item()*'],
  'function(xs:anyAtomicType) as xs:integer?': [
    'function(xs:anyAtomicType) as xs:integer*',
    'function(xs:integer) as xs:integer?',
  ],
  'function(xs:anyAtomicType) as xs:integer': [
    'function(xs:anyAtomicType) as xs:integer?',
    'function(xs:integer) as xs:integer',
  ],
  'function(xs:integer, xs:integer) as item()*': ['function(*)'],
  // Maps, whose values are given for a key of any type or not at all, and arrays.
  'map(*)': ['function(xs:anyAtomicType) as item()*'],
  'map(xs:string, item()*)': ['map(*)'],
  'map(xs:string, xs:integer+)': ['map(xs:string, item()*)', 'function(xs:anyAtomicType) as xs:integer*'],
  'map(xs:string, xs:integer)': ['map(xs:string, xs:integer+)', 'function(xs:anyAtomicType) as xs:integer?'],
  'map(xs:token, xs:integer)': ['map(xs:string, xs:integer)'],
  'map(xs:string, xs:string)': ['map(xs:string, item()*)'],
  'array(*)': ['function(xs:integer) as item()*'],
  'array(xs:integer?)': ['array(*)', 'function(xs:integer) as xs:integer?'],
  'array(xs:integer)': ['array(xs:integer?)', 'function(xs:integer) as xs:integer'],
  'array(array(xs:integer))': ['array(*)'],
};
const ITEM_TYPES = Object.keys(SUPERTYPES);

/** A type and every type above it. */
function typeAndSupertypes(type: string): Set<string> {
  return new Set([type, ...(SUPERTYPES[type] ?? []).flatMap((above) => [...typeAndSupertypes(above)])]);
}

/** Each occurrence indicator with those that allow every number of items it does (XPath §2.5.6.1). */
const WIDER_INDICATORS = { '': ['', '?', '+', '*'], '?': ['?', '*'], '+': ['+', '*'], '*': ['*'] } as const;

/** An item type with an occurrence indicator, in parentheses for the indicator to be of the whole of a function type. */
const sequenceType = (type: string, indicator: string): string => `(${type})${indicator}`;

/**
 * The ways one sequence type is compared with another, each an expression that is true when the first is a subtype: as
 * a function's result, and as its parameter, where the function's own must be the wider.
 */
const COMPARISONS = {
  'the result of a function': (from: string, to: string) =>
    `function() as ${from} { error() } instance of function() as ${to}`,
  'a parameter of a function': (from: string, to: string) =>
    `function($value as ${to}) { $value } instance of function(${from}) as item()*`,
};

const compiler = new XPathCompiler({ cache: false });

describe.each(Object.entries(COMPARISONS))('a type is a subtype of another, as %s', (_name, isSubtype) => {
  it.each(ITEM_TYPES)('for %s: of itself and those above it alone (XPath §2.5.6.2)', (from) => {
    const supertypes = ITEM_TYPES.filter((to) => compiler.compile(isSubtype(from, to)).evaluateBoolean(null));
    expect(new Set(supertypes)).toEqual(typeAndSupertypes(from));
  });

  it.each(Object.entries(WIDER_INDICATORS))(
    'for the occurrence indicator "%s": of the item type above it with one as wide (XPath §2.5.6.1)',
    (indicator, wider) => {
      for (const from of ITEM_TYPES) {
        for (const to of [from, ...(SUPERTYPES[from] ?? [])]) {
          const indicators = Object.keys(WIDER_INDICATORS).filter((other) =>
            compiler.compile(isSubtype(sequenceType(from, indicator), sequenceType(to, other))).evaluateBoolean(null)
          );
          expect(new Set(indicators), `${from}${indicator} and ${to}`).toEqual(new Set(wider));
        }
      }
    }
  );

  it.each([
    ['empty-sequence()', ['empty-sequence()', 'xs:integer?', 'xs:integer*', 'xs:error?']],
    ['xs:error', ['empty-sequence()', 'xs:integer', 'xs:integer?', 'xs:integer+', 'xs:integer*', 'xs:error?']],
    ['xs:error?', ['empty-sequence()', 'xs:integer?', 'xs:integer*', 'xs:error?']],
    ['xs:integer?', ['xs:integer?', 'xs:integer*']],
  ])('for %s, a type that may hold nothing', (from, supertypes) => {
    const others = ['empty-sequence()', 'xs:integer', 'xs:integer?', 'xs:integer+', 'xs:integer*', 'xs:error?'];
    expect(others.filter((to) => compiler.compile(isSubtype(from, to)).evaluateBoolean(null))).toEqual(supertypes);
  });
});
