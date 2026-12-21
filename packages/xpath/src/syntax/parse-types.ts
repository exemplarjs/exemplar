import { Occurrence } from '@exemplarjs/xdm';
import { collapseWhitespace, isNcName } from '@exemplarjs/xml/internal';
import { XPathErrorCode } from '@/api/xpath-exception';
import type {
  AtomicOrUnionTypeSyntax,
  DocumentTestSyntax,
  ElementOrAttributeTestSyntax,
  ItemTypeSyntax,
  KindTestSyntax,
  SchemaTestSyntax,
  SequenceTypeSyntax,
  SingleTypeSyntax,
  UnresolvedName,
} from './syntax-tree.ts';
import type { TokenStream } from './token-stream.ts';
import { TokenKind } from './tokens.ts';

/** The occurrence indicators, by symbol. */
const OCCURRENCES: ReadonlyMap<string, Occurrence> = new Map(
  Object.entries({ '?': Occurrence.ZERO_OR_ONE, '*': Occurrence.ZERO_OR_MORE, '+': Occurrence.ONE_OR_MORE })
);

/**
 * Parses a sequence type, such as `xs:integer*` or `empty-sequence()`. An occurrence indicator
 * that follows binds to the type, so `4 treat as item() + - 5` subtracts 5 from `4 treat as item()+`.
 */
export function parseSequenceType(tokens: TokenStream): SequenceTypeSyntax {
  if (tokens.atKeywordThen('empty-sequence', '(')) return parseEmptyTest(tokens, 'empty-sequence-type');
  const start = tokens.start;
  const itemType = parseItemType(tokens);
  const symbol = tokens.peek();
  const occurrence = symbol.kind === TokenKind.SYMBOL ? OCCURRENCES.get(symbol.text) : undefined;
  if (occurrence !== undefined) tokens.next();
  return {
    kind: 'item-sequence-type',
    itemType,
    occurrence: occurrence ?? Occurrence.EXACTLY_ONE,
    start,
    end: tokens.end,
  };
}

/** Parses an item type: `item()`, a kind test, a function, map or array test, an atomic type, or one in parentheses. */
function parseItemType(tokens: TokenStream): ItemTypeSyntax {
  if (tokens.takeSymbol('(')) {
    const itemType = parseItemType(tokens);
    tokens.expectSymbol(')');
    return itemType;
  }
  if (tokens.atKeywordThen('item', '(')) return parseEmptyTest(tokens, 'any-item-test');
  if (tokens.atKeywordThen('function', '(')) return parseFunctionTest(tokens);
  if (tokens.atKeywordThen('map', '(')) return parseMapTest(tokens);
  if (tokens.atKeywordThen('array', '(')) return parseArrayTest(tokens);
  if (atKindTest(tokens)) return parseKindTest(tokens);
  return parseAtomicOrUnionType(tokens);
}

/** Whether a kind test starts at the current token: its name, then `(`. */
export function atKindTest(tokens: TokenStream): boolean {
  // The `(` first: most names have none after them, and it costs less than the lookup.
  if (!tokens.atSymbol('(', 1)) return false;
  const name = tokens.peek().localName;
  return KIND_TEST_PARSERS.has(name) && tokens.atKeyword(name);
}

/** Parses an atomic or union type's name. */
function parseAtomicOrUnionType(tokens: TokenStream): AtomicOrUnionTypeSyntax {
  const start = tokens.start;
  const name = tokens.expectName('a type');
  return { kind: 'atomic-or-union-type', name, start, end: tokens.end };
}

/** Parses a test written as a keyword and `()`, such as `item()`, `text()` or `empty-sequence()`. */
function parseEmptyTest<Kind extends string>(
  tokens: TokenStream,
  kind: Kind
): { kind: Kind; start: number; end: number } {
  const start = tokens.expectOpening();
  tokens.expectSymbol(')');
  return { kind, start, end: tokens.end };
}

/** Takes the `*)` that ends `function(*)`, `map(*)` or `array(*)`, if it is there. */
function takeWildcard(tokens: TokenStream): boolean {
  if (!tokens.takeSymbol('*')) return false;
  tokens.expectSymbol(')');
  return true;
}

/** Parses `function(*)` or `function(types) as type`. */
function parseFunctionTest(tokens: TokenStream): ItemTypeSyntax {
  const start = tokens.expectOpening();
  if (takeWildcard(tokens)) return { kind: 'any-function-test', start, end: tokens.end };
  const parameterTypes = tokens.listUntil(')', parseSequenceType);
  tokens.expectKeyword('as');
  const returnType = parseSequenceType(tokens);
  return { kind: 'typed-function-test', parameterTypes, returnType, start, end: tokens.end };
}

/** Parses `map(*)` or `map(key-type, value-type)`. */
function parseMapTest(tokens: TokenStream): ItemTypeSyntax {
  const start = tokens.expectOpening();
  if (takeWildcard(tokens)) return { kind: 'any-map-test', start, end: tokens.end };
  const keyType = parseAtomicOrUnionType(tokens);
  tokens.expectSymbol(',');
  const valueType = parseSequenceType(tokens);
  tokens.expectSymbol(')');
  return { kind: 'typed-map-test', keyType, valueType, start, end: tokens.end };
}

/** Parses `array(*)` or `array(member-type)`. */
function parseArrayTest(tokens: TokenStream): ItemTypeSyntax {
  const start = tokens.expectOpening();
  if (takeWildcard(tokens)) return { kind: 'any-array-test', start, end: tokens.end };
  const memberType = parseSequenceType(tokens);
  tokens.expectSymbol(')');
  return { kind: 'typed-array-test', memberType, start, end: tokens.end };
}

/** Parses one kind of kind test at its name. */
type KindTestParser = (tokens: TokenStream) => KindTestSyntax;

/** The parser of each kind test, by its name, such as `element` in `element(title)`. */
const KIND_TEST_PARSERS = new Map<string, KindTestParser>([
  ['node', (tokens) => parseEmptyTest(tokens, 'any-kind-test')],
  ['text', (tokens) => parseEmptyTest(tokens, 'text-test')],
  ['comment', (tokens) => parseEmptyTest(tokens, 'comment-test')],
  ['namespace-node', (tokens) => parseEmptyTest(tokens, 'namespace-node-test')],
  ['document-node', parseDocumentTest],
  ['element', parseElementOrAttributeTest],
  ['attribute', parseElementOrAttributeTest],
  ['schema-element', parseSchemaTest],
  ['schema-attribute', parseSchemaTest],
  ['processing-instruction', parseProcessingInstructionTest],
]);

/** Parses a kind test, such as `element(title)` or `processing-instruction()`, at its name. */
export function parseKindTest(tokens: TokenStream): KindTestSyntax {
  return (KIND_TEST_PARSERS.get(tokens.peek().localName) as KindTestParser)(tokens);
}

/** Parses `document-node()`, `document-node(element(...))` or `document-node(schema-element(...))`. */
function parseDocumentTest(tokens: TokenStream): KindTestSyntax {
  const start = tokens.expectOpening();
  let elementTest: DocumentTestSyntax['elementTest'];
  if (tokens.atKeywordThen('element', '(')) elementTest = parseElementOrAttributeTest(tokens);
  else if (tokens.atKeywordThen('schema-element', '(')) elementTest = parseSchemaTest(tokens);
  tokens.expectSymbol(')');
  return { kind: 'document-test', elementTest, start, end: tokens.end };
}

/**
 * Parses `element()`, `element(name)`, `element(name, type)` or `element(name, type?)`, and the same forms of
 * `attribute`, which takes no `?` after its type.
 */
function parseElementOrAttributeTest(tokens: TokenStream): ElementOrAttributeTestSyntax {
  const isElement = tokens.peek().localName === 'element';
  const start = tokens.expectOpening();
  let name: UnresolvedName | undefined;
  let typeName: UnresolvedName | undefined;
  let nillable = false;
  if (!tokens.atSymbol(')')) {
    name = tokens.takeSymbol('*') ? undefined : tokens.expectName('a name or "*"');
    if (tokens.takeSymbol(',')) {
      typeName = tokens.expectName('a type');
      nillable = isElement && tokens.takeSymbol('?');
    }
  }
  tokens.expectSymbol(')');
  return { kind: isElement ? 'element-test' : 'attribute-test', name, typeName, nillable, start, end: tokens.end };
}

/** Parses `schema-element(name)` or `schema-attribute(name)`. */
function parseSchemaTest(tokens: TokenStream): SchemaTestSyntax {
  const kind = tokens.peek().localName === 'schema-element' ? 'schema-element-test' : 'schema-attribute-test';
  const start = tokens.expectOpening();
  const name = tokens.expectName();
  tokens.expectSymbol(')');
  return { kind, name, start, end: tokens.end };
}

/**
 * Parses `processing-instruction()`, or with a target as a name or a string. A string target is
 * whitespace-normalized and must then be a name without a colon, or the test raises XPTY0004.
 */
function parseProcessingInstructionTest(tokens: TokenStream): KindTestSyntax {
  const start = tokens.expectOpening();
  let target: string | undefined;
  const token = tokens.peek();
  if (tokens.takeKind(TokenKind.STRING)) {
    target = collapseWhitespace(token.text);
    if (!isNcName(target))
      tokens.failAt(token, `"${target}" is not a valid processing instruction target`, XPathErrorCode.TYPE_MISMATCH);
  } else if (!tokens.atSymbol(')')) target = tokens.expectNcName('a target name or a string');
  tokens.expectSymbol(')');
  return { kind: 'processing-instruction-test', target, start, end: tokens.end };
}

/** Parses the type of a cast: an atomic type's name and an optional `?`. */
export function parseSingleType(tokens: TokenStream): SingleTypeSyntax {
  const start = tokens.start;
  const name = tokens.expectName('a type');
  const allowsEmpty = tokens.takeSymbol('?');
  return { kind: 'single-type', name, allowsEmpty, start, end: tokens.end };
}
