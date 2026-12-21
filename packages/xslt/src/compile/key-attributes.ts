import type { ExpandedName } from '@exemplarjs/xdm';
import { type ExpressionSyntax, FN_NAMESPACE, type UnresolvedName } from '@exemplarjs/xpath/internal';
import { isSameName } from '@/runtime/patterns/patterns';
import { resolveNamespace } from './expressions.ts';

/** A `readsOnlyKeyAttributes` argument for an expression whose effective boolean value is taken. */
const FOR_EFFECTIVE_BOOLEAN_VALUE = true;
/** A `readsOnlyKeyAttributes` argument for an expression whose value is taken. */
const FOR_VALUE = false;

/** The `fn` functions whose result depends on their arguments alone, whatever the focus and the run. */
// oxfmt-ignore
const CONTEXT_FREE_FUNCTIONS: ReadonlySet<string> = new Set(['boolean', 'concat', 'contains', 'contains-token', 'empty',
  'ends-with', 'exists', 'lower-case', 'matches', 'normalize-space', 'not', 'starts-with', 'string', 'string-length',
  'tokenize', 'upper-case']);

/** Those of them that ask only whether their argument is empty or true, and so read nothing of a node it selects. */
const EFFECTIVE_BOOLEAN_FUNCTIONS: ReadonlySet<string> = new Set(['boolean', 'empty', 'exists', 'not']);

/** The `fn` functions that, with no argument, read the context node's expanded name and nothing else; `name` reads its prefix too. */
const NAME_FUNCTIONS: ReadonlySet<string> = new Set(['local-name', 'namespace-uri']);

/** What a walk of one expression shares: the namespaces in scope where it is written, and what it has found to read so far. */
interface KeyAttributeScan {
  readonly namespaces: ReadonlyMap<string, string>;
  readonly attributes: ExpandedName[];
  readsName: boolean;
}

/** What a predicate reads of its context element when it reads nothing else: attributes by name, and maybe the name. */
export interface KeyReads {
  readonly attributes: readonly ExpandedName[];
  readonly readsName: boolean;
}

/** Notes an attribute a step reads; false for a name whose prefix is not declared. */
function tryAddKeyAttribute(name: UnresolvedName, { namespaces, attributes }: KeyAttributeScan): boolean {
  const namespaceURI = resolveNamespace(name, namespaces, '');
  if (namespaceURI === undefined) return false;
  const attribute = { namespaceURI, localName: name.localName };
  if (!attributes.some((known) => isSameName(known, attribute))) attributes.push(attribute);
  return true;
}

/** Notes that an expression reads its context element's name; true, as reading it is allowed. */
function markNameRead(scan: KeyAttributeScan): true {
  scan.readsName = true;
  return true;
}

/**
 * Whether an expression reads only its context element's name and attributes by name. `usesEffectiveBooleanValue`
 * says its value is used for its truth alone: only there may it be `self::name`, whose value as a
 * string is the element's text.
 */
function readsOnlyKeyAttributes(
  syntax: ExpressionSyntax,
  usesEffectiveBooleanValue: boolean,
  scan: KeyAttributeScan
): boolean {
  switch (syntax.kind) {
    case 'literal': {
      return true;
    }
    case 'sequence': {
      return syntax.items.every((item) => readsOnlyKeyAttributes(item, FOR_VALUE, scan));
    }
    case 'logical':
    case 'comparison':
    case 'string-concatenation': {
      const operandsUseEffectiveBooleanValue = syntax.kind === 'logical' && usesEffectiveBooleanValue;
      return [syntax.left, syntax.right].every((operand) =>
        readsOnlyKeyAttributes(operand, operandsUseEffectiveBooleanValue, scan)
      );
    }
    case 'function-call': {
      const { localName } = syntax.name;
      if (resolveNamespace(syntax.name, scan.namespaces, FN_NAMESPACE) !== FN_NAMESPACE) return false;
      if (syntax.arguments.length === 0) return NAME_FUNCTIONS.has(localName) && markNameRead(scan);
      const argumentsUseEffectiveBooleanValue = EFFECTIVE_BOOLEAN_FUNCTIONS.has(localName);
      return (
        CONTEXT_FREE_FUNCTIONS.has(localName) &&
        syntax.arguments.every((argument) =>
          readsOnlyKeyAttributes(argument as ExpressionSyntax, argumentsUseEffectiveBooleanValue, scan)
        )
      );
    }
    case 'axis-step': {
      const { axis, nodeTest, predicates } = syntax;
      if (nodeTest.kind !== 'name-test' || predicates.length > 0) return false;
      if (axis === 'attribute') return tryAddKeyAttribute(nodeTest.name, scan);
      return axis === 'self' && usesEffectiveBooleanValue && markNameRead(scan);
    }
    default: {
      return false;
    }
  }
}

/**
 * The attributes a predicate reads of its context element, and whether it reads the element's name, when it reads
 * nothing else; undefined when it reads anything more, such as a variable, a position, a child or the element's
 * text. Such a predicate has one answer for every element of a name with the same attribute values.
 *
 * @example
 * contains(@class, ' topic/p ')   // [class], not the name
 * self::p or local-name() = 'div' // [], the name
 * @id = $id                       // undefined
 * self::p = 'x'                   // undefined: compares the element's text
 */
export function keyReadsOf(predicate: ExpressionSyntax, namespaces: ReadonlyMap<string, string>): KeyReads | undefined {
  const scan: KeyAttributeScan = { namespaces, attributes: [], readsName: false };
  return readsOnlyKeyAttributes(predicate, FOR_EFFECTIVE_BOOLEAN_VALUE, scan) ? scan : undefined;
}
