import type { Axis, ComparisonOperator as ValueOperator, Occurrence, XdmAtomicValue } from '@exemplarjs/xdm';
import type { TextSpan } from '@/api/xpath-exception';

/** Where a part of an expression sits in its text: the offset of its first character and the offset just past its last. */
export type Span = TextSpan;

/** A node of the syntax tree, of one kind, with its span. */
interface SyntaxNode<Kind extends string> extends Span {
  readonly kind: Kind;
  /** Set on one expression written in parentheses, whose parentheses the tree otherwise drops. */
  readonly inParentheses?: true;
}

/** A node with a name: on its own, as a name test or a variable reference, or with more, as a function call. */
interface NamedSyntax<Kind extends string> extends SyntaxNode<Kind> {
  readonly name: UnresolvedName;
}

/**
 * A name as written, before its prefix is resolved: `title` has prefix `''`, `dc:title` prefix
 * `dc`, and `Q{http://example.com}title` its namespace URI and no prefix.
 */
export interface UnresolvedName extends Span {
  readonly prefix: string;
  /** The namespace URI written in braces, or undefined when the name has none. */
  readonly namespaceURI: string | undefined;
  readonly localName: string;
}

// Types.

/** An atomic or union type named in a sequence type, such as `xs:integer`. */
export type AtomicOrUnionTypeSyntax = NamedSyntax<'atomic-or-union-type'>;

/** `node()`. */
export type AnyKindTestSyntax = SyntaxNode<'any-kind-test'>;

/** `document-node()`, or `document-node(element(...))` for documents with one such element. */
export interface DocumentTestSyntax extends SyntaxNode<'document-test'> {
  readonly elementTest: ElementOrAttributeTestSyntax | SchemaTestSyntax | undefined;
}

/**
 * `element()`, `element(name)` or `element(name, type)`, or the same forms of `attribute`; `element(*)` is written as
 * `element()`.
 */
export interface ElementOrAttributeTestSyntax extends SyntaxNode<'element-test' | 'attribute-test'> {
  /** The node's name, or undefined for any. */
  readonly name: UnresolvedName | undefined;
  readonly typeName: UnresolvedName | undefined;
  /** Whether an element test's type is followed by `?`, which lets the element be nilled. */
  readonly nillable: boolean;
}

/** `schema-element(name)` or `schema-attribute(name)`. */
export type SchemaTestSyntax = NamedSyntax<'schema-element-test' | 'schema-attribute-test'>;

/** `processing-instruction()` or `processing-instruction(target)`, the target given as a name or a string. */
export interface ProcessingInstructionTestSyntax extends SyntaxNode<'processing-instruction-test'> {
  /** The target, or undefined for any. */
  readonly target: string | undefined;
}

/** `comment()`, `text()` or `namespace-node()`, which ask for a kind alone. */
export type KindOnlyTestSyntax = SyntaxNode<'comment-test' | 'text-test' | 'namespace-node-test'>;

/** A test of a node's kind, and of its name where the kind has one. */
export type KindTestSyntax =
  | AnyKindTestSyntax
  | DocumentTestSyntax
  | ElementOrAttributeTestSyntax
  | SchemaTestSyntax
  | ProcessingInstructionTestSyntax
  | KindOnlyTestSyntax;

/** `item()`, `function(*)`, `map(*)` or `array(*)`, which take any item, function, map or array. */
export type WildcardTypeSyntax = SyntaxNode<'any-item-test' | 'any-function-test' | 'any-map-test' | 'any-array-test'>;

/** `function(xs:string, item()*) as xs:boolean`. */
export interface TypedFunctionTestSyntax extends SyntaxNode<'typed-function-test'> {
  readonly parameterTypes: readonly SequenceTypeSyntax[];
  readonly returnType: SequenceTypeSyntax;
}

/** `map(xs:string, item()*)`. */
export interface TypedMapTestSyntax extends SyntaxNode<'typed-map-test'> {
  readonly keyType: AtomicOrUnionTypeSyntax;
  readonly valueType: SequenceTypeSyntax;
}

/** `array(xs:integer)`. */
export interface TypedArrayTestSyntax extends SyntaxNode<'typed-array-test'> {
  readonly memberType: SequenceTypeSyntax;
}

/** What each item of a sequence type must be; parentheses around one are dropped. */
export type ItemTypeSyntax =
  | WildcardTypeSyntax
  | AtomicOrUnionTypeSyntax
  | KindTestSyntax
  | TypedFunctionTestSyntax
  | TypedMapTestSyntax
  | TypedArrayTestSyntax;

/** `empty-sequence()`. */
export type EmptySequenceTypeSyntax = SyntaxNode<'empty-sequence-type'>;

/** An item type with an occurrence indicator, such as `xs:integer*`. */
export interface ItemSequenceTypeSyntax extends SyntaxNode<'item-sequence-type'> {
  readonly itemType: ItemTypeSyntax;
  readonly occurrence: Occurrence;
}

/** A sequence type as written: `empty-sequence()`, or an item type with an occurrence indicator. */
export type SequenceTypeSyntax = EmptySequenceTypeSyntax | ItemSequenceTypeSyntax;

/** The type of a cast: an atomic type's name, and whether `?` allows the empty sequence. */
export interface SingleTypeSyntax extends NamedSyntax<'single-type'> {
  readonly allowsEmpty: boolean;
}

// Steps.

/** The axes a step can take. */
export type AxisName = Axis;

/** A test of one name, such as `title` or `dc:title`. */
export type NameTestSyntax = NamedSyntax<'name-test'>;

/** `*`: any name. */
export type AnyNameTestSyntax = SyntaxNode<'any-name-test'>;

/** `dc:*` or `Q{uri}*`: any local name in one namespace. */
export type NamespaceTestSyntax = SyntaxNode<'namespace-test'> & Pick<UnresolvedName, 'prefix' | 'namespaceURI'>;

/** `*:title`: one local name in any namespace. */
export type LocalNameTestSyntax = SyntaxNode<'local-name-test'> & Pick<UnresolvedName, 'localName'>;

/** What a step's nodes must be: a kind test or a name test. */
export type NodeTestSyntax =
  | KindTestSyntax
  | NameTestSyntax
  | AnyNameTestSyntax
  | NamespaceTestSyntax
  | LocalNameTestSyntax;

/**
 * A step along an axis, with its predicates. Abbreviations are expanded: `@id` is
 * `attribute::id`, `..` is `parent::node()`, and `//` in a path is `descendant-or-self::node()`.
 */
export interface AxisStepSyntax extends SyntaxNode<'axis-step'> {
  readonly axis: AxisName;
  readonly nodeTest: NodeTestSyntax;
  readonly predicates: readonly ExpressionSyntax[];
}

// Expressions.

/** An integer, decimal, double or string literal, as the value it stands for. */
export interface LiteralSyntax extends SyntaxNode<'literal'> {
  readonly value: XdmAtomicValue;
}

/** `$name`. */
export type VariableReferenceSyntax = NamedSyntax<'variable-reference'>;

/** `.`. */
export type ContextItemSyntax = SyntaxNode<'context-item'>;

/** `/`: the root of the tree holding the context node. */
export type RootSyntax = SyntaxNode<'root'>;

/** `(a, b)` or `()`; one expression in parentheses is that expression. */
export interface SequenceSyntax extends SyntaxNode<'sequence'> {
  readonly items: readonly ExpressionSyntax[];
}

/** A `?` in an argument list, which makes a call a partial application. */
export type ArgumentPlaceholderSyntax = SyntaxNode<'argument-placeholder'>;

/** An argument of a call: an expression or a placeholder. */
export type ArgumentSyntax = ExpressionSyntax | ArgumentPlaceholderSyntax;

/** `name(arguments)`; `a => name(b)` is written as the call it stands for, `name(a, b)`. */
export interface FunctionCallSyntax extends NamedSyntax<'function-call'> {
  readonly arguments: readonly ArgumentSyntax[];
}

/** `name#arity`. */
export interface NamedFunctionReferenceSyntax extends NamedSyntax<'named-function-reference'> {
  readonly arity: number;
}

/** A parameter of an inline function, with its declared type when it has one. */
export interface ParameterSyntax extends Span {
  readonly name: UnresolvedName;
  readonly type: SequenceTypeSyntax | undefined;
}

/** `function($a as xs:integer) as xs:integer { $a + 1 }`; an empty body is the empty sequence. */
export interface InlineFunctionSyntax extends SyntaxNode<'inline-function'> {
  readonly parameters: readonly ParameterSyntax[];
  readonly returnType: SequenceTypeSyntax | undefined;
  readonly body: ExpressionSyntax;
}

/** One `key : value` entry of a map constructor. */
export interface MapEntrySyntax {
  readonly key: ExpressionSyntax;
  readonly value: ExpressionSyntax;
}

/** `map { key : value, ... }`. */
export interface MapConstructorSyntax extends SyntaxNode<'map-constructor'> {
  readonly entries: readonly MapEntrySyntax[];
}

/** `[a, b]`: an array with one member for each expression. */
export interface SquareArrayConstructorSyntax extends SyntaxNode<'square-array-constructor'> {
  readonly members: readonly ExpressionSyntax[];
}

/** `array { a, b }`: an array with one member for each item of the expression. */
export interface CurlyArrayConstructorSyntax extends SyntaxNode<'curly-array-constructor'> {
  readonly content: ExpressionSyntax;
}

/** A lookup's key: an expression, with `?name` and `?1` written as the literals they stand for, or `*` for every key. */
export type LookupKeySyntax = ExpressionSyntax | '*';

/** `base?key`; `?key`, which looks up in the context item, is written as `.?key`. */
export interface LookupSyntax extends SyntaxNode<'lookup'> {
  readonly base: ExpressionSyntax;
  readonly key: LookupKeySyntax;
}

/** `base[predicate]`, filtering a primary expression; a predicate on a step belongs to the step. */
export interface FilterSyntax extends SyntaxNode<'filter'> {
  readonly base: ExpressionSyntax;
  readonly predicate: ExpressionSyntax;
}

/** `function-expression(arguments)`, calling a function item; `a => $f(b)` is written as `$f(a, b)`. */
export interface DynamicCallSyntax extends SyntaxNode<'dynamic-call'> {
  readonly function: ExpressionSyntax;
  readonly arguments: readonly ArgumentSyntax[];
}

/** Two or more steps joined by `/`, such as `a/b`, or `/a`, whose first step is the root. */
export interface PathSyntax extends SyntaxNode<'path'> {
  readonly steps: readonly ExpressionSyntax[];
}

/** An operation on two operands, written between them. */
interface BinarySyntax<Kind extends string, Operator extends string> extends SyntaxNode<Kind> {
  readonly operator: Operator;
  readonly left: ExpressionSyntax;
  readonly right: ExpressionSyntax;
}

/** An operation on an operand and a type, as `instance of` and `cast as` are. */
interface TypeOperationSyntax<Kind extends string, Type> extends SyntaxNode<Kind> {
  readonly operand: ExpressionSyntax;
  readonly type: Type;
}

/** `a or b`, `a and b`. */
export type LogicalSyntax = BinarySyntax<'logical', 'or' | 'and'>;

/** The comparison operators: value, general and node comparisons. */
export type ComparisonOperator = ValueOperator | '=' | '!=' | '<' | '<=' | '>' | '>=' | 'is' | '<<' | '>>';

/** `a eq b`, `a = b`, `a is b` and the other comparisons. */
export type ComparisonSyntax = BinarySyntax<'comparison', ComparisonOperator>;

/** `a || b`. */
export type StringConcatenationSyntax = BinarySyntax<'string-concatenation', '||'>;

/** `a to b`. */
export type RangeSyntax = BinarySyntax<'range', 'to'>;

/** The arithmetic operators. */
export type ArithmeticOperator = '+' | '-' | '*' | 'div' | 'idiv' | 'mod';

/** `a + b`, `a div b` and the other arithmetic. */
export type ArithmeticSyntax = BinarySyntax<'arithmetic', ArithmeticOperator>;

/** `a union b` (or `a | b`), `a intersect b`, `a except b`. */
export type SetOperationSyntax = BinarySyntax<'set-operation', 'union' | 'intersect' | 'except'>;

/** `a ! b`: `b` evaluated for each item of `a`. */
export type SimpleMapSyntax = BinarySyntax<'simple-map', '!'>;

/** `-a` or `+a`. */
export interface UnarySyntax extends SyntaxNode<'unary'> {
  readonly operator: '+' | '-';
  readonly operand: ExpressionSyntax;
}

/** `a instance of type` or `a treat as type`. */
export type SequenceTypeOperationSyntax = TypeOperationSyntax<'instance-of' | 'treat-as', SequenceTypeSyntax>;

/** `a cast as type` or `a castable as type`. */
export type CastSyntax = TypeOperationSyntax<'cast-as' | 'castable-as', SingleTypeSyntax>;

/** One `$name in expression` or `$name := expression` of a `for`, `let`, `some` or `every`. */
export interface VariableBindingSyntax extends Span {
  readonly name: UnresolvedName;
  readonly expression: ExpressionSyntax;
}

/** An expression that binds variables: its bindings, then the body it returns or, for `some` and `every`, tests. */
interface BindingExpressionSyntax<Kind extends string> extends SyntaxNode<Kind> {
  readonly bindings: readonly VariableBindingSyntax[];
  readonly body: ExpressionSyntax;
}

/** `for $a in x, $b in y return body`. */
export type ForSyntax = BindingExpressionSyntax<'for'>;

/** `let $a := x, $b := y return body`. */
export type LetSyntax = BindingExpressionSyntax<'let'>;

/** `some $a in x satisfies condition`, or `every`. */
export type QuantifiedSyntax = BindingExpressionSyntax<'some' | 'every'>;

/** `if (condition) then a else b`. */
export interface IfSyntax extends SyntaxNode<'if'> {
  readonly condition: ExpressionSyntax;
  readonly thenExpression: ExpressionSyntax;
  readonly elseExpression: ExpressionSyntax;
}

/** Any XPath expression. */
export type ExpressionSyntax =
  | LiteralSyntax
  | VariableReferenceSyntax
  | ContextItemSyntax
  | RootSyntax
  | SequenceSyntax
  | FunctionCallSyntax
  | NamedFunctionReferenceSyntax
  | InlineFunctionSyntax
  | MapConstructorSyntax
  | SquareArrayConstructorSyntax
  | CurlyArrayConstructorSyntax
  | LookupSyntax
  | FilterSyntax
  | DynamicCallSyntax
  | PathSyntax
  | AxisStepSyntax
  | LogicalSyntax
  | ComparisonSyntax
  | StringConcatenationSyntax
  | RangeSyntax
  | ArithmeticSyntax
  | SetOperationSyntax
  | SimpleMapSyntax
  | UnarySyntax
  | SequenceTypeOperationSyntax
  | CastSyntax
  | ForSyntax
  | LetSyntax
  | QuantifiedSyntax
  | IfSyntax;

/** A function for each kind of syntax, given a node of that kind and what it is compiled in. */
export type SyntaxCompilers<Syntax extends { readonly kind: string }, Context, Compiled> = {
  readonly [Kind in Syntax['kind']]: (syntax: Syntax & { readonly kind: Kind }, context: Context) => Compiled;
};
