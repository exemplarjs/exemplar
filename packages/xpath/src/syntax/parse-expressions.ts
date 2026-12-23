import { parsePathExpression } from './parse-paths.ts';
import { parseArgumentList, parseArrowTarget } from './parse-primaries.ts';
import { parseSequenceType, parseSingleType } from './parse-types.ts';
import type { ExpressionSyntax, VariableBindingSyntax } from './syntax-tree.ts';
import { isNcNameToken, type TokenStream } from './token-stream.ts';
import { TokenKind } from './tokens.ts';

/** Parses `Expr`: one or more expressions separated by commas, a sequence when there are several. */
export function parseExpression(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  const first = parseExpressionSingle(tokens);
  if (!tokens.atSymbol(',')) return first;
  const items = [first];
  while (tokens.takeSymbol(',')) items.push(parseExpressionSingle(tokens));
  return { kind: 'sequence', items, start, end: tokens.end };
}

/** The keywords that start an expression that binds variables, each before a `$`. */
const BINDING_KEYWORDS = ['for', 'let', 'some', 'every'] as const;

/** Parses `ExprSingle`: a `for`, `let`, `some`, `every` or `if` expression, or an `or` expression. */
export function parseExpressionSingle(tokens: TokenStream): ExpressionSyntax {
  if (tokens.atSymbol('$', 1)) {
    const kind = BINDING_KEYWORDS.find((keyword) => tokens.atKeyword(keyword));
    if (kind !== undefined) return parseBindingExpression(tokens, kind);
  }
  if (tokens.atKeywordThen('if', '(')) return parseIf(tokens);
  return parseBinary(tokens, LOOSEST_PRECEDENCE);
}

/** Parses the bindings of a `for`, `some` or `every` (`$a in x, ...`) or of a `let` (`$a := x, ...`). */
function parseBindings(tokens: TokenStream, separator: 'in' | ':='): VariableBindingSyntax[] {
  const bindings: VariableBindingSyntax[] = [];
  do {
    const start = tokens.start;
    tokens.expectSymbol('$');
    const name = tokens.expectName('a variable name');
    if (separator === 'in') tokens.expectKeyword('in');
    else tokens.expectSymbol(':=');
    const expression = parseExpressionSingle(tokens);
    bindings.push({ name, expression, start, end: tokens.end });
  } while (tokens.takeSymbol(','));
  return bindings;
}

/** Parses `for $a in x, ... return body`, `let $a := x, ... return body` or `some $a in x, ... satisfies body`, or `every`. */
function parseBindingExpression(tokens: TokenStream, kind: (typeof BINDING_KEYWORDS)[number]): ExpressionSyntax {
  const start = tokens.start;
  tokens.next();
  const bindings = parseBindings(tokens, kind === 'let' ? ':=' : 'in');
  tokens.expectKeyword(kind === 'for' || kind === 'let' ? 'return' : 'satisfies');
  const body = parseExpressionSingle(tokens);
  return { kind, bindings, body, start, end: tokens.end };
}

/** Parses `if (condition) then a else b`. */
function parseIf(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.expectOpening();
  const condition = parseExpression(tokens);
  tokens.expectSymbol(')');
  tokens.expectKeyword('then');
  const thenExpression = parseExpressionSingle(tokens);
  tokens.expectKeyword('else');
  const elseExpression = parseExpressionSingle(tokens);
  return { kind: 'if', condition, thenExpression, elseExpression, start, end: tokens.end };
}

/** A binary operator: the kind of expression it makes and how tightly it binds. */
interface BinaryOperator {
  readonly kind: 'logical' | 'comparison' | 'string-concatenation' | 'range' | 'arithmetic' | 'set-operation';
  readonly operator: string;
  /** Its level in `OPERATOR_LEVELS`; higher binds tighter. */
  readonly precedence: number;
}

/** The binary operators by how tightly they bind, loosest first: each level's kind, and its symbols and keywords. */
const OPERATOR_LEVELS: readonly (readonly [BinaryOperator['kind'], string])[] = [
  ['logical', 'or'],
  ['logical', 'and'],
  ['comparison', 'eq ne lt le gt ge is = != < <= > >= << >>'],
  ['string-concatenation', '||'],
  ['range', 'to'],
  ['arithmetic', '+ -'],
  ['arithmetic', '* div idiv mod'],
  ['set-operation', 'union |'],
  ['set-operation', 'intersect except'],
];

/** The binary operators by symbol or keyword, each with its level as its precedence; `|` is `union`. */
const BINARY_OPERATORS: ReadonlyMap<string, BinaryOperator> = new Map(
  OPERATOR_LEVELS.flatMap(([kind, texts], precedence) =>
    texts.split(' ').map((text) => [text, { kind, operator: text === '|' ? 'union' : text, precedence }] as const)
  )
);

/** The precedence of the loosest operators, `or`. */
const LOOSEST_PRECEDENCE = 0;

/** The binary operator at the current token, or undefined. */
function binaryOperatorAt(tokens: TokenStream): BinaryOperator | undefined {
  const token = tokens.peek();
  if (token.kind === TokenKind.SYMBOL) return BINARY_OPERATORS.get(token.text);
  return token.kind === TokenKind.NAME && isNcNameToken(token) ? BINARY_OPERATORS.get(token.localName) : undefined;
}

/**
 * Parses the binary operators from `or` to `intersect`, each operand a type operation, taking
 * only operators that bind at least as tightly as `minimum`: `a or b and c = d + e * f` is
 * `a or (b and (c = (d + (e * f))))`.
 */
function parseBinary(tokens: TokenStream, minimum: number): ExpressionSyntax {
  const start = tokens.start;
  let left = parseTypeOperations(tokens);
  // A comparison or range stops any operator of its own precedence from following it, as `a + b + c` may.
  let ceiling = Number.POSITIVE_INFINITY;
  for (;;) {
    const binaryOperator = binaryOperatorAt(tokens);
    if (binaryOperator === undefined || binaryOperator.precedence < minimum || binaryOperator.precedence >= ceiling)
      return left;
    const { kind, operator } = binaryOperator;
    tokens.next();
    const right = parseBinary(tokens, binaryOperator.precedence + 1);
    left = { kind, operator, left, right, start, end: tokens.end } as ExpressionSyntax;
    if (kind === 'comparison' || kind === 'range') ceiling = binaryOperator.precedence;
  }
}

/** The type operations, in the order they may follow an arrow expression: their two keywords, their kind, and how their type is read. */
const TYPE_OPERATIONS = [
  { keyword: 'cast', followedBy: 'as', kind: 'cast-as', parseType: parseSingleType },
  { keyword: 'castable', followedBy: 'as', kind: 'castable-as', parseType: parseSingleType },
  { keyword: 'treat', followedBy: 'as', kind: 'treat-as', parseType: parseSequenceType },
  { keyword: 'instance', followedBy: 'of', kind: 'instance-of', parseType: parseSequenceType },
] as const;

/** Parses an arrow expression, then any `cast as`, `castable as`, `treat as` and `instance of`, each at most once, in that order. */
function parseTypeOperations(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  let operand = parseArrow(tokens);
  if (tokens.peek().kind !== TokenKind.NAME) return operand;
  for (const operation of TYPE_OPERATIONS) operand = withTypeOperation(tokens, start, operand, operation);
  return operand;
}

/** The operand with a type operation such as `instance of type` applied, when its two keywords come next. */
function withTypeOperation(
  tokens: TokenStream,
  start: number,
  operand: ExpressionSyntax,
  { keyword, followedBy, kind, parseType }: (typeof TYPE_OPERATIONS)[number]
): ExpressionSyntax {
  if (!(tokens.atKeyword(keyword) && tokens.atKeyword(followedBy, 1))) return operand;
  tokens.next();
  tokens.next();
  return { kind, operand, type: parseType(tokens), start, end: tokens.end } as ExpressionSyntax;
}

/** Parses `a => f(b) => ...` as the calls it stands for, each function a name, a variable or an expression in parentheses. */
function parseArrow(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  let operand = parseUnary(tokens);
  while (tokens.takeSymbol('=>')) {
    if (tokens.peek().kind === TokenKind.NAME) {
      const name = tokens.expectName();
      const argumentList = [operand, ...parseArgumentList(tokens)];
      operand = { kind: 'function-call', name, arguments: argumentList, start, end: tokens.end };
    } else {
      const target = parseArrowTarget(tokens);
      const argumentList = [operand, ...parseArgumentList(tokens)];
      operand = { kind: 'dynamic-call', function: target, arguments: argumentList, start, end: tokens.end };
    }
  }
  return operand;
}

/** Parses `-a`, `+a`, or any run of signs, then a simple map expression. */
function parseUnary(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  if (!(tokens.atSymbol('-') || tokens.atSymbol('+'))) return parseSimpleMap(tokens);
  const operator = tokens.next().text as '+' | '-';
  const operand = parseUnary(tokens);
  return { kind: 'unary', operator, operand, start, end: tokens.end };
}

/** Parses `a ! b ! ...`. */
function parseSimpleMap(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  let left = parsePathExpression(tokens);
  while (tokens.takeSymbol('!')) {
    const right = parsePathExpression(tokens);
    left = { kind: 'simple-map', operator: '!', left, right, start, end: tokens.end };
  }
  return left;
}
