import type { Expression } from '@/expressions/expression';
import { CurlyArrayConstructor } from '@/expressions/structures/curly-array-constructor';
import { Lookup } from '@/expressions/structures/lookup';
import { MapConstructor } from '@/expressions/structures/map-constructor';
import { SquareArrayConstructor } from '@/expressions/structures/square-array-constructor';
import { ContextItem } from '@/expressions/values/context-item';
import type {
  CurlyArrayConstructorSyntax,
  LookupSyntax,
  MapConstructorSyntax,
  SquareArrayConstructorSyntax,
  UnaryLookupSyntax,
} from '@/syntax/syntax-tree';
import type { BuildContext } from './build-context.ts';
import { build } from './builder.ts';

/** Builds `map { key: value, ... }`. */
export function buildMapConstructor(syntax: MapConstructorSyntax, context: BuildContext): Expression {
  const entries = syntax.entries.map((entry) => ({
    key: build(entry.key, context),
    value: build(entry.value, context),
  }));
  return new MapConstructor(entries);
}

/** Builds `[a, b]`. */
export function buildSquareArray(syntax: SquareArrayConstructorSyntax, context: BuildContext): Expression {
  return new SquareArrayConstructor(syntax.members.map((member) => build(member, context)));
}

/** Builds `array { a, b }`. */
export function buildCurlyArray(syntax: CurlyArrayConstructorSyntax, context: BuildContext): Expression {
  return new CurlyArrayConstructor(build(syntax.content, context));
}

/** Builds `base?key`, and `?key`, which looks up in the context item. */
export function buildLookup(syntax: LookupSyntax | UnaryLookupSyntax, context: BuildContext): Expression {
  const base = syntax.kind === 'lookup' ? build(syntax.base, context) : new ContextItem(context.focusType);
  return new Lookup(base, syntax.key === '*' ? undefined : build(syntax.key, context));
}
