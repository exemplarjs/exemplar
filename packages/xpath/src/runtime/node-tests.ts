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
import { LruCache } from '@exemplarjs/xml/internal';
import type { CompilerStateKey } from '@/static/compiler-state';
import { namespaceOf, type ResolvedName, resolveElementName, resolvePlainName } from '@/static/name-resolution';
import type { NamespaceContext, StaticContext } from '@/static/static-context';
import { compileItemType } from '@/static/type-resolution';
import type { AnyKindTestSyntax, AxisName, KindTestSyntax, NodeTestSyntax, UnresolvedName } from '@/syntax/syntax-tree';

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

/** A step test whose node test is the same in every tree: a kind with any name, or a wildcard on the namespace axis. */
class ConstantStepTest implements StepTest {
  readonly kind: number;
  readonly refine: ((node: XdmNode) => boolean) | undefined;
  readonly #test: NodeTest;

  constructor(test: NodeTest, refine?: (node: XdmNode) => boolean) {
    this.kind = test.kind;
    this.refine = refine;
    this.#test = test;
  }

  forTree(): NodeTest {
    return this.#test;
  }
}

/**
 * A test whose node test depends on the tree's name table: kept for the last table, and found
 * again when the table changes or, if it lacked the name, has since gained names.
 */
abstract class TableStepTest implements StepTest {
  readonly kind: number;
  readonly refine = undefined;
  #lastNames: NameTable | undefined;
  #lastSize = 0;
  #lastTest: NodeTest | undefined;

  constructor(kind: number) {
    this.kind = kind;
  }

  forTree({ names }: Tree): NodeTest {
    const last = this.#lastTest;
    if (names === this.#lastNames && last !== undefined && (last.name !== NO_NAME || names.size === this.#lastSize))
      return last;
    this.#lastNames = names;
    this.#lastSize = names.size;
    const test = this.testFor(names);
    this.#lastTest = test;
    return test;
  }

  /** The node test for a name table. */
  protected abstract testFor(names: NameTable): NodeTest;
}

/** A name test, `para` or `@id`: the kind with the name's code in the tree's name table. */
class NameStepTest extends TableStepTest {
  readonly #name: ResolvedName;

  constructor(kind: number, name: ResolvedName) {
    super(kind);
    this.#name = name;
  }

  protected testFor(names: NameTable): NodeTest {
    return { kind: this.kind, name: names.lookup(this.#name.namespaceURI, this.#name.localName) };
  }
}

/**
 * A wildcard name test, `p:*` or `*:local`: the principal kind with any name that matches the
 * wildcard, which the tree's axes test by name code. A tree whose name table holds no such name
 * gets a test that passes nothing.
 */
class WildcardStepTest extends TableStepTest {
  readonly #wildcard: NameWildcard;
  readonly #anyNameTest: NodeTest;

  constructor(kind: number, wildcard: NameWildcard) {
    super(kind);
    this.#wildcard = wildcard;
    this.#anyNameTest = { kind, name: ANY_NAME, wildcard };
  }

  protected testFor(names: NameTable): NodeTest {
    return this.#wildcard.anyNameMatches(names) ? this.#anyNameTest : { kind: this.kind, name: NO_NAME };
  }
}

/** How many step tests a compiler shares, so that one compiling many expressions stays bounded. */
const STEP_TEST_CAPACITY = 4096;

/** The step tests a compiler has made, by kind and name or wildcard, shared by every step that writes the same test. */
const STEP_TESTS: CompilerStateKey<LruCache<string, StepTest>> = { make: () => new LruCache(STEP_TEST_CAPACITY) };

/** The compiler's step test for a key, made the first time it is asked for. */
function sharedTest(context: NodeTestContext, key: string, make: () => StepTest): StepTest {
  return context.compilerState.get(STEP_TESTS).computeIfAbsent(key, make);
}

/** A step test of a kind and, when given, a name, keyed by the name's EQName. */
function stepTest(context: NodeTestContext, kind: number, name?: ResolvedName): StepTest {
  if (name === undefined) return sharedTest(context, `${kind}`, () => new ConstantStepTest({ kind, name: ANY_NAME }));
  const key = `${kind}Q{${name.namespaceURI}}${name.localName}`;
  return sharedTest(context, key, () => new NameStepTest(kind, name));
}

/** A wildcard step test; a namespace node's name is its prefix, which is tested without the name table. */
function wildcardTest(context: NodeTestContext, kind: number, key: string, makeWildcard: () => NameWildcard): StepTest {
  return sharedTest(context, `${kind}${key}`, () => {
    const wildcard = makeWildcard();
    return kind === NodeKind.NAMESPACE
      ? new ConstantStepTest({ kind, name: ANY_NAME, wildcard })
      : new WildcardStepTest(kind, wildcard);
  });
}

/** Resolves a name test's name by the principal kind: elements take the default element namespace. */
function resolveTestName(name: UnresolvedName, kind: number, context: NamespaceContext): ResolvedName {
  return kind === NodeKind.ELEMENT ? resolveElementName(name, context) : resolvePlainName(name, context);
}

/** What a node test is compiled in: the namespaces its names are resolved by, and the compiler's state that shares the tests. */
export type NodeTestContext = NamespaceContext & Pick<StaticContext, 'compilerState'>;

/** Compiles a step's node test for its axis. */
export function compileNodeTest(syntax: NodeTestSyntax, axis: AxisName, context: NodeTestContext): StepTest {
  const principal = principalKind(axis);
  switch (syntax.kind) {
    case 'name-test': {
      return stepTest(context, principal, resolveTestName(syntax.name, principal, context));
    }
    case 'any-name-test': {
      return stepTest(context, principal);
    }
    case 'namespace-test': {
      const namespaceURI = syntax.namespaceURI ?? namespaceOf(syntax.prefix, syntax, context);
      return wildcardTest(context, principal, `Q{${namespaceURI}}*`, () => NameWildcard.inNamespace(namespaceURI));
    }
    case 'local-name-test': {
      const localName = syntax.localName;
      return wildcardTest(context, principal, `*:${localName}`, () => NameWildcard.withLocalName(localName));
    }
    case 'any-kind-test': {
      return stepTest(context, ANY_KIND);
    }
    default: {
      return kindTest(syntax, context);
    }
  }
}

/**
 * A kind test as a step test. One that asks only for a kind and a name, as `element(a)` and
 * `attribute()` do, is tested as the name test it is equal to; one that asks more of each node, as
 * `document-node(element(a))` does, or that no node passes, is refined by the item type's own test.
 */
function kindTest(syntax: Exclude<KindTestSyntax, AnyKindTestSyntax>, context: NodeTestContext): StepTest {
  const matcher = compileItemType(syntax, context);
  const { shape } = matcher;
  // A type no node has, as `element(a, xs:integer)`, tests nodes of the kind its test names.
  const namedKind = syntax.kind === 'attribute-test' ? NodeKind.ATTRIBUTE : NodeKind.ELEMENT;
  const kind = shape.kind === 'node' ? (shape.nodeKind as number) : namedKind;
  const asksKindAndName = shape.kind === 'node' && shape.target === undefined && shape.element === undefined;
  if (!asksKindAndName) return new ConstantStepTest({ kind, name: ANY_NAME }, (node) => matcher.matches(node));
  const name = syntax.kind === 'element-test' || syntax.kind === 'attribute-test' ? syntax.name : undefined;
  return stepTest(context, kind, name === undefined ? undefined : resolveTestName(name, kind, context));
}
