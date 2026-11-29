import type { UnresolvedName } from './syntax-tree.ts';

/** The kinds of token an XPath expression is made of. */
export const TokenKind = {
  /** A name, such as `title`, `dc:title` or `Q{http://example.com}title`; keywords are names too. */
  NAME: 'name',
  /** A name test of any local name in one namespace: `dc:*` or `Q{http://example.com}*`. */
  NAMESPACE_WILDCARD: 'namespace-wildcard',
  /** A name test of one local name in any namespace: `*:title`. */
  LOCAL_NAME_WILDCARD: 'local-name-wildcard',
  INTEGER: 'integer',
  DECIMAL: 'decimal',
  DOUBLE: 'double',
  STRING: 'string',
  /** An operator or punctuation, such as `(`, `//` or `!=`. */
  SYMBOL: 'symbol',
  /** The end of the expression. */
  END: 'end',
} as const;

export type TokenKind = (typeof TokenKind)[keyof typeof TokenKind];

/** One token of an expression, with where it sits in the text and, for a name or a wildcard, the parts of the name. */
export interface Token extends UnresolvedName {
  readonly kind: TokenKind;
  /** The symbol, a number as written, a string literal's value, or a name as written. */
  readonly text: string;
}
