import {
  ANY_KIND,
  ANY_NAME,
  type NameTable,
  NameWildcard,
  NO_NAME,
  NodeKind,
  type NodeTest,
  type Tree,
  type XdmNode,
} from '@exemplarjs/xdm';
import { namespaceOf, type ResolvedName, resolveElementName, resolvePlainName } from '@/static/name-resolution';
import type { NamespaceContext } from '@/static/static-context';
import { compileItemType } from '@/static/type-resolution';
import type { AxisName, NodeTestSyntax, UnresolvedName } from '@/syntax/syntax-tree';

/**
 * A step's node test, compiled: the axis-level test of a kind, a name or a wildcard, made for each
 * tree, since names are coded per tree, and a refinement of each node for what that test cannot
 * say, such as a kind test's type or a wildcard on the namespace axis.
 */
export interface StepTest {
  /** The kind of every node the test lets through, or ANY_KIND. */
  readonly kind: number;

  forTree(tree: Tree): NodeTest;

  readonly refine: ((node: XdmNode) => boolean) | undefined;
}

/** The kind of every node a step selects, when its test or its axis says: `@*` attributes, `para` elements; undefined for `node()` on the other axes. */
export function stepNodeKind(axis: AxisName, { kind }: StepTest): NodeKind | undefined {
  if (kind !== ANY_KIND) return kind as NodeKind;
  if (axis === 'attribute') return NodeKind.ATTRIBUTE;
  return axis === 'namespace' ? NodeKind.NAMESPACE : undefined;
}

/** The kind of node an axis's name tests select: attributes on the attribute axis, namespaces on the namespace axis, else elements. */
function principalKind(axis: AxisName): number {
  if (axis === 'attribute') return NodeKind.ATTRIBUTE;
  return axis === 'namespace' ? NodeKind.NAMESPACE : NodeKind.ELEMENT;
}

/**
 * A wildcard name test, `p:*` or `*:local`: the principal kind with any name that matches the
 * wildcard, which the tree's axes test by name code. A tree whose name table holds no such name
 * gets a test that passes nothing; a namespace node's name is its prefix, which no table holds.
 */
function wildcardTest(kind: number, wildcard: NameWildcard): StepTest {
  const matching: NodeTest = { kind, name: ANY_NAME, wildcard };
  if (kind === NodeKind.NAMESPACE) return { kind, forTree: () => matching, refine: undefined };
  const noName: NodeTest = { kind, name: NO_NAME };
  let lastNames: NameTable | undefined;
  let lastSize = 0;
  let lastTest = matching;
  return {
    kind,
    forTree({ names }) {
      // A table that lacked the name may since have gained it.
      if (names !== lastNames || (lastTest === noName && names.size !== lastSize)) {
        lastNames = names;
        lastSize = names.size;
        lastTest = wildcard.anyNameMatches(names) ? matching : noName;
      }
      return lastTest;
    },
    refine: undefined,
  };
}

/** A step test of a kind and, when given, a name, with an optional refinement. */
function stepTest(kind: number, name: ResolvedName | undefined, refine?: (node: XdmNode) => boolean): StepTest {
  if (name === undefined) {
    const test: NodeTest = { kind, name: ANY_NAME };
    return { kind, forTree: () => test, refine };
  }
  let lastTree: Tree | undefined;
  let lastNames: NameTable | undefined;
  let lastTest: NodeTest = { kind, name: ANY_NAME };
  return {
    kind,
    forTree(tree) {
      // A tree with no nodes holds attributes made one at a time, so a name it lacked may since have been added.
      if (tree === lastTree && (lastTest.name !== NO_NAME || tree.size > 0)) return lastTest;
      lastTree = tree;
      // Trees that share a name table share the test, unless the table lacked the name, which it may since have gained.
      if (tree.names !== lastNames || lastTest.name === NO_NAME) {
        lastNames = tree.names;
        lastTest = { kind, name: tree.names.lookup(name.namespaceURI, name.localName) };
      }
      return lastTest;
    },
    refine,
  };
}

/** Resolves a name test's name by the principal kind: elements take the default element namespace. */
function resolveTestName(name: UnresolvedName, kind: number, context: NamespaceContext): ResolvedName {
  return kind === NodeKind.ELEMENT ? resolveElementName(name, context) : resolvePlainName(name, context);
}

/** Compiles a step's node test for its axis. */
export function compileNodeTest(syntax: NodeTestSyntax, axis: AxisName, context: NamespaceContext): StepTest {
  const principal = principalKind(axis);
  switch (syntax.kind) {
    case 'name-test': {
      return stepTest(principal, resolveTestName(syntax.name, principal, context));
    }
    case 'any-name-test': {
      return stepTest(principal, undefined);
    }
    case 'namespace-test': {
      const namespaceURI = syntax.namespaceURI ?? namespaceOf(syntax.prefix, syntax, context);
      return wildcardTest(principal, NameWildcard.inNamespace(namespaceURI));
    }
    case 'local-name-test': {
      const localName = syntax.localName;
      return wildcardTest(principal, NameWildcard.withLocalName(localName));
    }
    case 'any-kind-test': {
      return stepTest(ANY_KIND, undefined);
    }
    default: {
      return kindTest(syntax, context);
    }
  }
}

/** The node kind each kind test selects. */
const KIND_OF_TEST: Readonly<Record<string, number>> = {
  'element-test': NodeKind.ELEMENT,
  'attribute-test': NodeKind.ATTRIBUTE,
  'schema-element-test': NodeKind.ELEMENT,
  'schema-attribute-test': NodeKind.ATTRIBUTE,
  'document-test': NodeKind.DOCUMENT,
  'processing-instruction-test': NodeKind.PROCESSING_INSTRUCTION,
  'comment-test': NodeKind.COMMENT,
  'text-test': NodeKind.TEXT,
  'namespace-node-test': NodeKind.NAMESPACE,
};

/**
 * A kind test as a step test. One that asks only for a kind and a name, as `element(a)` and
 * `attribute()` do, is tested as the name test it is equal to; one that asks more of each node, as
 * `document-node(element(a))` does, or that no node passes, is refined by the item type's own test.
 */
function kindTest(
  syntax: Exclude<
    NodeTestSyntax,
    { kind: 'name-test' | 'any-name-test' | 'namespace-test' | 'local-name-test' | 'any-kind-test' }
  >,
  context: NamespaceContext
): StepTest {
  const matcher = compileItemType(syntax, context);
  const kind = KIND_OF_TEST[syntax.kind] as number;
  const { shape } = matcher;
  const asksKindAndName = shape.kind === 'node' && shape.target === undefined && shape.element === undefined;
  if (!asksKindAndName) return stepTest(kind, undefined, (node) => matcher.matches(node));
  const name = syntax.kind === 'element-test' || syntax.kind === 'attribute-test' ? syntax.name : undefined;
  return stepTest(kind, name === undefined ? undefined : resolveTestName(name, kind, context));
}
