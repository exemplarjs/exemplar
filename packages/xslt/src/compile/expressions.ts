import {
  type ExpressionSyntax,
  expandedKey,
  FN_NAMESPACE,
  type UnresolvedName,
  type VariableReferenceSyntax,
  firstItemOf,
  visitSyntax,
} from '@exemplarjs/xpath/internal';
import {
  ConstantTemplate,
  CompositeTemplate,
  SingleExpressionTemplate,
  type ValueTemplate,
} from '@/runtime/expressions/value-templates';
import { parseValueTemplate } from '@/stylesheet/syntax';
import type { ElementCompiler } from './element-compiler.ts';

/** Compiles a value template: constant text, expressions in braces, or both. */
export function compileValueTemplate(
  { element, stylesheet, frame }: ElementCompiler,
  text: string,
  attribute: string
): ValueTemplate {
  const segments = parseValueTemplate(text);
  if (typeof segments === 'string')
    return stylesheet.fail(segments.includes('{') ? 'XTSE0350' : 'XTSE0370', segments, element, attribute);
  if (segments.every((segment) => typeof segment === 'string')) return new ConstantTemplate(segments.join(''));
  // With XSLT 1.0 behavior, each expression of an attribute value template gives its first item alone; a shadow
  // attribute's template, a static one, is no attribute value template (§3.13.2).
  const isFirstItemOnly = !frame.region.isStatic && stylesheet.isBackwardsCompatible(element, attribute);
  const templates = segments.map((segment) => {
    if (typeof segment === 'string') return new ConstantTemplate(segment);
    const value = stylesheet.compileExpression(element, segment.expression, attribute, frame, segment.start);
    return new SingleExpressionTemplate(isFirstItemOnly ? firstItemOf(value) : value);
  });
  return templates.length === 1 ? (templates[0] as ValueTemplate) : new CompositeTemplate(templates);
}

/** An `isCall` argument for a function named as `name#arity`, not called. */
const NOT_A_CALL = false;

/** A function an expression calls or names, with the number of arguments it takes. */
interface FunctionUse {
  readonly namespaceURI: string;
  readonly localName: string;
  readonly arity: number;
  /** Whether it is called, by name or with `=>`, rather than named as `name#arity`. */
  readonly isCall: boolean;
}

/** The syntax kinds of map and array constructors, a dynamic call on which looks a key up. */
const MAP_OR_ARRAY_CONSTRUCTORS: ReadonlySet<ExpressionSyntax['kind']> = new Set<ExpressionSyntax['kind']>([
  'map-constructor',
  'square-array-constructor',
  'curly-array-constructor',
]);

/** What an expression's syntax tree shows of it, with each name resolved by the namespaces in scope where it is written. */
export class ExpressionAnalysis {
  readonly functions: FunctionUse[] = [];
  /** The variables it reads, as expanded keys. */
  readonly variables: string[] = [];
  /** The variables it binds itself, by `for`, `let`, `some`, `every` or an inline function's parameters, as expanded keys. */
  readonly boundVariables: string[] = [];
  /**
   * What each dynamic call calls: the expanded key of a variable, or undefined for any other expression. A call on a
   * map or array constructor is a lookup, and is left out.
   */
  readonly dynamicCalls: (string | undefined)[] = [];
  readonly #namespaces: ReadonlyMap<string, string>;

  constructor(syntax: ExpressionSyntax, namespaces: ReadonlyMap<string, string>) {
    this.#namespaces = namespaces;
    visitSyntax(syntax, (node) => this.#visitNode(node));
  }

  /** Adds what one node shows: a function called or named, a variable read or bound, a dynamic call. */
  #visitNode(node: ExpressionSyntax): void {
    if (node.kind === 'function-call') {
      this.#addFunction(node.name, node.arguments.length);
    } else if (node.kind === 'named-function-reference') {
      this.#addFunction(node.name, node.arity, NOT_A_CALL);
    } else if (node.kind === 'variable-reference') {
      this.#addVariable(node, this.variables);
    } else if (node.kind === 'dynamic-call') {
      const target = node.function;
      if (MAP_OR_ARRAY_CONSTRUCTORS.has(target.kind)) return;
      this.dynamicCalls.push(target.kind === 'variable-reference' ? this.#variableKeyOf(target) : undefined);
    } else if (node.kind === 'for' || node.kind === 'let' || node.kind === 'some' || node.kind === 'every') {
      for (const binding of node.bindings) this.#addVariable(binding, this.boundVariables);
    } else if (node.kind === 'inline-function') {
      for (const parameter of node.parameters) this.#addVariable(parameter, this.boundVariables);
    }
  }

  /** Adds a function, unprefixed in the standard namespace; one with an undeclared prefix is left to the compiler. */
  #addFunction(name: UnresolvedName, arity: number, isCall = true): void {
    const namespaceURI = resolveNamespace(name, this.#namespaces, FN_NAMESPACE);
    if (namespaceURI !== undefined) this.functions.push({ namespaceURI, localName: name.localName, arity, isCall });
  }

  /** Adds to a list the variable a reference reads or a binding binds; one with an undeclared prefix is left out. */
  #addVariable(reference: Pick<VariableReferenceSyntax, 'name'>, variables: string[]): void {
    const key = this.#variableKeyOf(reference);
    if (key !== undefined) variables.push(key);
  }

  /** The expanded key of the variable a reference reads or a binding binds, or undefined for a prefix that is not declared. */
  #variableKeyOf({ name }: Pick<VariableReferenceSyntax, 'name'>): string | undefined {
    const namespaceURI = resolveNamespace(name, this.#namespaces, '');
    return namespaceURI === undefined ? undefined : expandedKey({ namespaceURI, localName: name.localName });
  }
}

/** The namespace of a name as written: its own, its prefix's, or `defaultNamespace` when it has neither. */
export function resolveNamespace(
  name: UnresolvedName,
  namespaces: ReadonlyMap<string, string>,
  defaultNamespace: string
): string | undefined {
  return name.namespaceURI ?? (name.prefix === '' ? defaultNamespace : namespaces.get(name.prefix));
}
