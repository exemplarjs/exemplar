import { Axis } from '@exemplarjs/xdm';
import { parseExpression } from './parse-expressions.ts';
import { parsePostfixExpression } from './parse-primaries.ts';
import { atKindTest, parseKindTest } from './parse-types.ts';
import type { AxisName, AxisStepSyntax, ExpressionSyntax, NodeTestSyntax } from './syntax-tree.ts';
import { isNcNameToken, nameOf, type TokenStream } from './token-stream.ts';
import { type Token, TokenKind } from './tokens.ts';

/** Every axis name. */
const AXES: ReadonlySet<string> = new Set(Object.values(Axis));

/** The symbols that can start a relative path, besides names, wildcards and literals. */
const PATH_START_SYMBOLS: ReadonlySet<string> = new Set(['*', '@', '.', '..', '$', '(', '?', '[']);

/** Whether a relative path can start at the current token: any name, wildcard or literal, or one of the symbols. */
function startsRelativePath(tokens: TokenStream): boolean {
  const { kind, text } = tokens.peek();
  return kind === TokenKind.SYMBOL ? PATH_START_SYMBOLS.has(text) : kind !== TokenKind.END;
}

/** The step `descendant-or-self::node()` that `//` stands for, spanning the `//`. */
function descendantOrSelfStep(token: Token): AxisStepSyntax {
  const { start, end } = token;
  return {
    kind: 'axis-step',
    axis: 'descendant-or-self',
    nodeTest: { kind: 'any-kind-test', start, end },
    predicates: [],
    start,
    end,
  };
}

/**
 * Parses a path: `/`, `/a`, `//a` or a relative path such as `a/b`. A lone `/` is the root only
 * when no relative path can follow it, so `/ * 5` is the path `/*` followed by a stray `5`.
 */
export function parsePathExpression(tokens: TokenStream): ExpressionSyntax {
  const start = tokens.start;
  const steps: ExpressionSyntax[] = [];
  if (tokens.atSymbol('/') || tokens.atSymbol('//')) {
    const slash = tokens.next();
    const root: ExpressionSyntax = { kind: 'root', start, end: slash.end };
    steps.push(root);
    if (slash.text === '//') steps.push(descendantOrSelfStep(slash));
    else if (!startsRelativePath(tokens)) return root;
  }
  parseRelativeSteps(tokens, steps);
  return steps.length === 1 ? (steps[0] as ExpressionSyntax) : { kind: 'path', steps, start, end: tokens.end };
}

/** Parses steps separated by `/` or `//` onto a list of steps. */
function parseRelativeSteps(tokens: TokenStream, steps: ExpressionSyntax[]): void {
  steps.push(parseStepExpression(tokens));
  for (;;) {
    if (tokens.atSymbol('//')) steps.push(descendantOrSelfStep(tokens.next()));
    else if (!tokens.takeSymbol('/')) return;
    steps.push(parseStepExpression(tokens));
  }
}

/** Parses a step: an axis step, abbreviated or not, or a postfix expression such as `$a[1]` or `f()`. */
function parseStepExpression(tokens: TokenStream): ExpressionSyntax {
  const token = tokens.peek();
  const start = token.start;
  if (token.kind === TokenKind.NAME) return parseNamedStep(tokens);
  if (tokens.takeSymbol('@')) return parseAxisStepRest(tokens, start, 'attribute', parseNodeTest(tokens));
  if (tokens.takeSymbol('..')) {
    const nodeTest: NodeTestSyntax = { kind: 'any-kind-test', start, end: token.end };
    return parseAxisStepRest(tokens, start, 'parent', nodeTest);
  }
  // A wildcard, `*`, `p:*` or `*:local`, is a name test on the child axis.
  const isWildcardToken = token.kind === TokenKind.NAMESPACE_WILDCARD || token.kind === TokenKind.LOCAL_NAME_WILDCARD;
  if (isWildcardToken || tokens.atSymbol('*')) return parseAxisStepRest(tokens, start, 'child', parseNodeTest(tokens));
  return parsePostfixExpression(tokens);
}

/** Parses a step that starts with a name: an axis, a kind test, a name test, or a call or constructor. */
function parseNamedStep(tokens: TokenStream): ExpressionSyntax {
  const token = tokens.peek();
  const start = token.start;
  if (tokens.atSymbol('::', 1)) {
    if (!isNcNameToken(token) || !AXES.has(token.localName)) tokens.fail('Expected an axis name');
    tokens.next();
    tokens.next();
    return parseAxisStepRest(tokens, start, token.localName as AxisName, parseNodeTest(tokens));
  }
  if (atKindTest(tokens)) {
    const nodeTest = parseKindTest(tokens);
    return parseAxisStepRest(tokens, start, defaultAxis(nodeTest), nodeTest);
  }
  if (startsNamedPrimary(tokens)) return parsePostfixExpression(tokens);
  return parseAxisStepRest(tokens, start, 'child', parseNodeTest(tokens));
}

/** Whether the name at the current token starts a function call, function reference or constructor. */
function startsNamedPrimary(tokens: TokenStream): boolean {
  if (tokens.atSymbol('(', 1) || tokens.atSymbol('#', 1)) return true;
  return tokens.atKeywordThen('map', '{') || tokens.atKeywordThen('array', '{');
}

/** The axis of a step written without one: `attribute` for attribute tests, `namespace` for `namespace-node()`, else `child`. */
function defaultAxis(nodeTest: NodeTestSyntax): AxisName {
  if (nodeTest.kind === 'attribute-test' || nodeTest.kind === 'schema-attribute-test') return 'attribute';
  return nodeTest.kind === 'namespace-node-test' ? 'namespace' : 'child';
}

/** Parses a node test: a kind test, a name, or a wildcard. */
function parseNodeTest(tokens: TokenStream): NodeTestSyntax {
  if (atKindTest(tokens)) return parseKindTest(tokens);
  const token = tokens.peek();
  const { start, end, prefix, namespaceURI, localName } = token;
  if (tokens.takeKind(TokenKind.NAME)) return { kind: 'name-test', name: nameOf(token), start, end };
  if (tokens.takeKind(TokenKind.NAMESPACE_WILDCARD))
    return { kind: 'namespace-test', prefix, namespaceURI, start, end };
  if (tokens.takeKind(TokenKind.LOCAL_NAME_WILDCARD)) return { kind: 'local-name-test', localName, start, end };
  if (!tokens.takeSymbol('*')) tokens.fail('Expected a name test or kind test');
  return { kind: 'any-name-test', start, end };
}

/** Parses the predicates of an axis step whose axis and node test have been read. */
function parseAxisStepRest(
  tokens: TokenStream,
  start: number,
  axis: AxisName,
  nodeTest: NodeTestSyntax
): AxisStepSyntax {
  const predicates: ExpressionSyntax[] = [];
  while (tokens.takeSymbol('[')) {
    predicates.push(parseExpression(tokens));
    tokens.expectSymbol(']');
  }
  return { kind: 'axis-step', axis, nodeTest, predicates, start, end: tokens.end };
}
