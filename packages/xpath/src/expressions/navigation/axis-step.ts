import {
  ANY_NAME,
  EMPTY_SEQUENCE,
  inDocumentOrder,
  NO_NAME,
  NO_NODE,
  type NodeIterator,
  NodeKind,
  type NodeTest,
  type Tree,
  XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { axisIterator } from '@exemplarjs/xdm';
import {
  ChildCounts,
  ChildIterator,
  hasNodeIndex,
  inIndexOrder,
  nodeListOnAxis,
  nodeSequenceOf,
  outermostIndexes,
  reversed,
  sequenceOf,
  SingletonSequence,
} from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import { clearSlots } from '@/expressions/control/cached-expression';
import { type Expression, StreamedExpression } from '@/expressions/expression';
import { after, type Awaitable } from '@/runtime/awaitable';
import { type DynamicContext, READS_ITEM } from '@/runtime/dynamic-context';
import { allItems, ArrayStream, type ItemStream } from '@/runtime/item-streams';
import {
  anyAttributeInRunsMatches,
  AttributeStream,
  AxisStream,
  FilteredStream,
  nextStringValueOf,
  NamedAttributeStream,
  FilteredNodeIterator,
  streamOf,
} from '@/runtime/node-streams';
import { stepNodeKind, type StepTest, unionOfTests } from '@/runtime/node-tests';
import type { AxisName } from '@/syntax/syntax-tree';
import { nodesOfKind } from '@/types/static-type';
import { contextNode } from './context-node.ts';
import { ConditionPredicate, PositionPredicate, type Predicate } from './predicate.ts';

const { ATTRIBUTE, ELEMENT } = NodeKind;

/** Any element, the nodes attributes belong to. */
const ANY_ELEMENT: NodeTest = { kind: ELEMENT, name: ANY_NAME };

/** The axes whose nodes come nearest first, opposite to document order. */
const REVERSE_AXES: ReadonlySet<AxisName> = new Set([
  'parent',
  'ancestor',
  'ancestor-or-self',
  'preceding',
  'preceding-sibling',
]);

/** What an axis step is made of. */
export interface AxisStepConfig {
  readonly axis: AxisName;
  readonly test: StepTest;
  /** The leading predicates that read no position: each a test of a node as the axis reaches it, as in `item[@id]`. */
  readonly conditions: readonly Expression[];
  /** A literal position, from 1, after the conditions, where the walk stops, as in `bidder[1]`. */
  readonly position: number | undefined;
  /** The predicates after those, each a filter of the nodes that are left, in the axis's order. */
  readonly predicates: readonly Predicate[];
  /** Whether it selects at most one node from any node, as `@id`, `..` and `item[1]` do. */
  readonly atMostOne: boolean;
  /** The slots of the conditions' parts that are the same for every node, cleared as the step starts; undefined for none. */
  readonly conditionSlots: readonly number[] | undefined;
}

/**
 * A step along an axis from the context node: `child::para`, `@id`, `ancestor::*[1]`.
 *
 * Its conditions are asked of each node as the axis reaches it, and a literal position after them
 * stops the walk there. The predicates after that filter what is left, in the axis's order, so
 * that `preceding-sibling::*[1]` is the nearest sibling. The nodes are given in document order.
 *
 * A path runs its steps on node indexes, by `indexesFrom`, and makes nodes only for its last. A
 * path of child steps, perhaps ending with an attribute step, runs from one node as a chain of
 * index iterators, by `indexIteratorAt`, `indexIteratorFrom` and `attributeStreamFrom`.
 */
export class AxisStep extends StreamedExpression {
  readonly axis: AxisName;
  readonly position: number | undefined;
  /** Whether the step has only conditions: no position, and no predicate after them. */
  readonly hasOnlyConditions: boolean;
  /** Whether the step can start or follow another in a chain of index iterators: children, tested only by its conditions. */
  readonly canChainChildren: boolean;
  /** Whether the step can end a chain of index iterators: attributes with nothing to ask of them but the test. */
  readonly canChainAttributes: boolean;
  /**
   * Whether a path can give the step a list of node indexes and take one back (`indexesFrom`), with
   * no node made: it has no predicates after its position, is not on the namespace axis, and on the
   * attribute axis has no position, as each element's attributes are read as one run.
   */
  readonly selectsFromIndexes: boolean;
  /** Whether the step reads an element's attributes as one run of the tree's attribute indexes. */
  readonly #readsAttributes: boolean;
  /** Whether the axis walks the tree's node indexes: any but the attribute and namespace axes. */
  readonly #isIndexedAxis: boolean;
  readonly #test: StepTest;
  readonly #conditions: readonly Expression[];
  readonly #predicates: readonly Predicate[];
  readonly #isReverse: boolean;
  readonly #conditionSlots: readonly number[] | undefined;
  /** Whether a node the axis test lets through is asked anything more. */
  readonly #hasChecks: boolean;
  /** Whether the step asks for attributes by their test alone, which a name test lets be found with no walk. */
  readonly #findsAttributeByName: boolean;

  constructor({ axis, test, conditions, position, predicates, atMostOne, conditionSlots }: AxisStepConfig) {
    super(nodesOfKind(atMostOne ? 'optional' : 'many', stepNodeKind(axis, test)), READS_ITEM);
    this.#conditionSlots = conditionSlots;
    this.axis = axis;
    this.position = position;
    this.#test = test;
    this.#conditions = conditions;
    this.#predicates = predicates;
    this.#isReverse = REVERSE_AXES.has(axis);
    this.#hasChecks = test.refine !== undefined || conditions.length > 0;
    this.hasOnlyConditions = position === undefined && predicates.length === 0;
    this.selectsFromIndexes =
      predicates.length === 0 && axis !== 'namespace' && (axis !== 'attribute' || position === undefined);
    this.#readsAttributes = axis === 'attribute' && this.selectsFromIndexes;
    this.#isIndexedAxis = axis !== 'attribute' && axis !== 'namespace';
    this.canChainChildren = axis === 'child' && this.hasOnlyConditions;
    this.canChainAttributes = this.#readsAttributes && !this.#hasChecks;
    this.#findsAttributeByName = this.canChainAttributes && test.kind === ATTRIBUTE;
    this.isAsync = conditions.some((part) => part.isAsync) || predicates.some((part) => part.isAsync);
  }

  /** The same step along another axis, as `//para` is `descendant::para`, or with another test. */
  onAxis(axis: AxisName, test = this.#test): AxisStep {
    return new AxisStep({
      axis,
      test,
      conditions: this.#conditions,
      position: this.position,
      predicates: this.#predicates,
      atMostOne: false,
      conditionSlots: this.#conditionSlots,
    });
  }

  /** The child step that selects what this one or another does, as `a | b`; undefined unless they differ only by name. */
  unionWith(step: AxisStep): AxisStep | undefined {
    if (!this.canChainChildren || !step.canChainChildren || this.#hasChecks || step.#hasChecks) return undefined;
    const test = unionOfTests(this.#test, step.#test);
    return test && this.onAxis('child', test);
  }

  // A focus held by index is answered by index; any other focus, an attribute or a namespace node, by its node.
  evaluate(context: DynamicContext): XdmValue {
    const tree = context.tree;
    return tree === undefined
      ? this.selectFrom(contextNode(context), context)
      : this.selectAt(tree, context.node, context);
  }

  override iterate(context: DynamicContext): ItemStream {
    const tree = context.tree;
    return tree === undefined ? super.iterate(context) : this.streamAt(tree, context.node, context);
  }

  override effectiveBooleanValue(context: DynamicContext): boolean {
    const tree = context.tree;
    return tree === undefined ? super.effectiveBooleanValue(context) : this.matchesAt(tree, context.node, context);
  }

  override evaluateAsString(context: DynamicContext): string | undefined {
    const tree = context.tree;
    return tree === undefined ? super.evaluateAsString(context) : this.stringAt(tree, context.node, context);
  }

  /** The nodes the step selects from a node, in document order. */
  selectFrom(node: XdmNode, context: DynamicContext): XdmValue {
    if (hasNodeIndex(node)) return this.selectAt(node.tree, node.index, context);
    clearSlots(this.#conditionSlots, context);
    return this.#applyPredicates(this.#inAxisOrder(node, context), context);
  }

  /** The nodes the step selects from a node by index, in document order. */
  selectAt(tree: Tree, index: number, context: DynamicContext): XdmValue {
    clearSlots(this.#conditionSlots, context);
    if (this.#readsAttributes) return this.#selectAttributesAt(tree, index, context);
    return this.#applyPredicates(this.#inAxisOrderAt(tree, index, context), context);
  }

  /** The attributes the step selects from an element by index */
  #selectAttributesAt(tree: Tree, index: number, context: DynamicContext): XdmValue {
    const attribute = this.#namedAttributeAt(tree, index);
    if (attribute === undefined) return allItems(this.#attributesAt(tree, index, context));
    return attribute === NO_NODE ? EMPTY_SEQUENCE : new SingletonSequence(new XdmNode(tree, ATTRIBUTE, attribute));
  }

  /** The nodes the axis reaches, filtered by the predicates after the position, in document order. */
  #applyPredicates(reached: XdmValue, context: DynamicContext): XdmValue {
    let nodes = reached;
    for (const predicate of this.#predicates) nodes = predicate.apply(nodes, context);
    // A reverse axis's predicates see its nodes nearest first.
    return this.#isReverse ? reversed(nodes) : nodes;
  }

  /** The nodes the step selects from a node by index, as a stream that walks a forward axis only as far as it is read. */
  streamAt(tree: Tree, index: number, context: DynamicContext): ItemStream {
    if (this.#readsAttributes) {
      clearSlots(this.#conditionSlots, context);
      return this.#attributesAt(tree, index, context);
    }
    const lazily = this.hasOnlyConditions && !this.#isReverse && this.#isIndexedAxis;
    if (!lazily) return streamOf(this.selectAt(tree, index, context));
    return new AxisStream(tree, this.indexIteratorAt(tree, index, context));
  }

  /** The indexes the axis reaches from a node by index that pass the step's checks, tested as they are reached: the start of a chain. */
  indexIteratorAt(tree: Tree, index: number, context: DynamicContext): NodeIterator {
    clearSlots(this.#conditionSlots, context);
    return this.#filterIndexes(tree, axisIterator(tree, index, this.axis, this.#test.forTree(tree)), context);
  }

  /** The step's children of each node a chain gives, tested as they are reached. Only where `canChainChildren`. */
  indexIteratorFrom(tree: Tree, parents: NodeIterator, context: DynamicContext): NodeIterator {
    clearSlots(this.#conditionSlots, context);
    return this.#filterIndexes(tree, new ChildIterator(tree, this.#test.forTree(tree), parents), context);
  }

  /** The step's attributes of each element a chain gives, as a stream: the end of a chain. Only where `canChainAttributes`. */
  attributeStreamFrom(tree: Tree, elements: NodeIterator): AttributeStream {
    return new AttributeStream(tree, elements, this.#test.forTree(tree));
  }

  /** The indexes of an iterator that pass the step's checks, a frame moved from one to the next for its conditions. */
  #filterIndexes(tree: Tree, nodes: NodeIterator, context: DynamicContext): NodeIterator {
    if (!this.#hasChecks) return nodes;
    const frame = this.#conditionFrame(context);
    return new FilteredNodeIterator(nodes, (node) => this.#matchesIndex(tree, node, frame));
  }

  /** Whether the step selects any node from a node by index: the walk stops at the first. */
  matchesAt(tree: Tree, index: number, context: DynamicContext): boolean {
    clearSlots(this.#conditionSlots, context);
    if (this.#readsAttributes) return this.#hasAttribute(tree, index, context);
    if (this.#predicates.length > 0 || !this.#isIndexedAxis) return this.selectAt(tree, index, context).length > 0;
    const nodes = axisIterator(tree, index, this.axis, this.#test.forTree(tree));
    return this.#nthPassing(nodes, this.position ?? 1, tree, this.#conditionFrame(context)) !== NO_NODE;
  }

  /** Whether a node has an attribute the step selects; none is made unless a condition asks of it. */
  #hasAttribute(tree: Tree, index: number, context: DynamicContext): boolean {
    const attribute = this.#namedAttributeAt(tree, index);
    if (attribute !== undefined) return attribute !== NO_NODE;
    if (this.#hasChecks) return this.#attributesAt(tree, index, context).next() !== undefined;
    const run = [tree.firstAttribute(index), tree.attributeLimit(index)];
    return anyAttributeInRunsMatches(tree, run, this.#test.forTree(tree));
  }

  /** The string value of the first node the step selects from a node by index; an attribute by name is read from the tree. */
  stringAt(tree: Tree, index: number, context: DynamicContext): string | undefined {
    clearSlots(this.#conditionSlots, context);
    const attribute = this.#namedAttributeAt(tree, index);
    if (attribute === undefined) return nextStringValueOf(this.streamAt(tree, index, context));
    return attribute === NO_NODE ? undefined : tree.attributeValue(attribute);
  }

  /** The attribute of one name the step finds on an element by index, or NO_NODE; undefined when it asks for no one name. */
  #namedAttributeAt(tree: Tree, index: number): number | undefined {
    if (!this.#findsAttributeByName) return undefined;
    const { name } = this.#test.forTree(tree);
    if (name === ANY_NAME) return undefined;
    // A name the tree has never seen is on none of its attributes.
    return name === NO_NAME ? NO_NODE : tree.findAttribute(index, name);
  }

  /** A focus to move from node to node for the conditions, or the context itself when there are none. */
  #conditionFrame(context: DynamicContext): DynamicContext {
    return this.#conditions.length > 0 ? context.newFrame() : context;
  }

  /**
   * The indexes of the step's nodes from each of the indexes of nodes of a tree, in document order
   * without duplicates. Only for a step that `selectsFromIndexes`, off the attribute axis.
   */
  indexesFrom(tree: Tree, from: readonly number[], context: DynamicContext): readonly number[] {
    clearSlots(this.#conditionSlots, context);
    const { axis, position } = this;
    const test = this.#test.forTree(tree);
    const found: number[] = [];
    const frame = this.#conditionFrame(context);
    // Children are read straight from the tree, by one iterator reset from node to node.
    const children = axis === 'child' ? new ChildIterator(tree, test) : undefined;
    for (const node of from) {
      const nodes = children === undefined ? axisIterator(tree, node, axis, test) : children.reset(node);
      if (position === undefined) this.#addPassing(nodes, tree, frame, found);
      else {
        const nth = this.#nthPassing(nodes, position, tree, frame);
        if (nth !== NO_NODE) found.push(nth);
      }
    }
    return inIndexOrder(found);
  }

  /**
   * The attributes the step selects from elements by index, as a stream over
   * their runs of attribute indexes. Only for a step on the attribute axis that `selectsFromIndexes`.
   */
  attributesOf(tree: Tree, elements: readonly number[], context: DynamicContext): ItemStream {
    clearSlots(this.#conditionSlots, context);
    const runs: number[] = [];
    for (const element of elements) runs.push(tree.firstAttribute(element), tree.attributeLimit(element));
    return this.#attributeRunStream(tree, runs, context);
  }

  /** The attributes the step selects from an element by index, as a stream. */
  #attributesAt(tree: Tree, index: number, context: DynamicContext): ItemStream {
    return this.#attributeRunStream(tree, [tree.firstAttribute(index), tree.attributeLimit(index)], context);
  }

  /** The step's attributes in runs; conditions on the name alone test each name, made once an attribute passes the node test. */
  #attributeRunStream(tree: Tree, runs: readonly number[], context: DynamicContext): ItemStream {
    const test = this.#test.forTree(tree);
    if (!this.#hasChecks) return new AttributeStream(tree, runs, test);
    const byName = anyAttributeInRunsMatches(tree, runs, test) ? this.#nameTestOf(context) : undefined;
    if (byName !== undefined) return new NamedAttributeStream(tree, runs, test, byName);
    const frame = this.#conditionFrame(context);
    return new FilteredStream(new AttributeStream(tree, runs, test), (item) => this.#passes(item as XdmNode, frame));
  }

  /** One test of a name for the step's conditions, when the test has no refinement and each condition reads only the name; else undefined. */
  #nameTestOf(context: DynamicContext): ((name: QName) => boolean) | undefined {
    if (this.#test.refine !== undefined) return undefined;
    const conditions = this.#conditions;
    const first = conditions[0]?.nameTest(context);
    if (first === undefined || conditions.length === 1) return first;
    const tests = [first];
    for (let index = 1; index < conditions.length; index++) {
      const test = (conditions[index] as Expression).nameTest(context);
      if (test === undefined) return undefined;
      tests.push(test);
    }
    return (name) => {
      for (const test of tests) if (!test(name)) return false;
      return true;
    };
  }

  /**
   * `//x[p]` from a node: the step's nodes among the children of the node and of every node below
   * it, in document order, found in one walk of the node's descendants. With a literal position
   * alone the walk counts each parent's children; otherwise the descendants are grouped by parent
   * and each group is filtered as the step filters a node's children.
   */
  childrenWithin(node: XdmNode, context: DynamicContext): XdmValue {
    clearSlots(this.#conditionSlots, context);
    const { position } = this;
    if (!hasNodeIndex(node)) return EMPTY_SEQUENCE;
    const { tree } = node;
    const descendants = axisIterator(tree, node.index, 'descendant', this.#test.forTree(tree));
    if (position !== undefined && this.#predicates.length === 0)
      return this.#nthOfEachParent(descendants, position, tree, context);
    const groups = new Map<number, XdmNode[]>();
    for (let next = descendants.next(); next !== NO_NODE; next = descendants.next()) {
      const parent = tree.parent(next);
      const group = groups.get(parent);
      if (group === undefined) groups.set(parent, [XdmNode.of(tree, next)]);
      else group.push(XdmNode.of(tree, next));
    }
    const selected: XdmNode[] = [];
    const frame = this.#conditionFrame(context);
    for (const group of groups.values()) {
      let nodes = this.#passing(group, frame);
      for (const predicate of this.#predicates) nodes = predicate.apply(nodes, context);
      for (let position = 0; position < nodes.length; position++) selected.push(nodes.at(position) as XdmNode);
    }
    return sequenceOf(inDocumentOrder(selected));
  }

  /** The nodes of a walk in document order that are the nth of their parent's children to pass the conditions. */
  #nthOfEachParent(nodes: NodeIterator, position: number, tree: Tree, context: DynamicContext): XdmValue {
    const counts = new ChildCounts();
    const found: number[] = [];
    const frame = this.#conditionFrame(context);
    for (let next = nodes.next(); next !== NO_NODE; next = nodes.next()) {
      if (this.#matchesIndex(tree, next, frame) && counts.countChild(tree, next) === position) found.push(next);
    }
    return nodeSequenceOf(tree, found);
  }

  /**
   * `//@a` from nodes of a tree, by index, in document order: the step's attributes of each node
   * and of every element below it, in document order, each once. Without a position or a
   * predicate they are runs of the tree's attribute indexes, one for each outermost subtree, read
   * as a stream; otherwise each element's are selected in turn.
   */
  attributesWithin(tree: Tree, nodes: readonly number[], context: DynamicContext): ItemStream {
    const subtrees = outermostIndexes(tree, nodes);
    if (this.selectsFromIndexes) {
      clearSlots(this.#conditionSlots, context);
      const runs: number[] = [];
      for (const node of subtrees) runs.push(tree.firstAttribute(node), tree.firstAttribute(tree.end(node)));
      return this.#attributeRunStream(tree, runs, context);
    }
    // An element's attributes come after it and before its descendants, so this is document order.
    const selected: XdmNode[] = [];
    for (const node of subtrees) {
      const elements = axisIterator(tree, node, 'descendant-or-self', ANY_ELEMENT);
      for (let next = elements.next(); next !== NO_NODE; next = elements.next()) {
        const found = this.selectAt(tree, next, context);
        for (let position = 0; position < found.length; position++) selected.push(found.at(position) as XdmNode);
      }
    }
    return new ArrayStream(sequenceOf(selected));
  }

  /** The nodes the axis reaches from an attribute or namespace node that pass the conditions, in the axis's order; with a position, only the node there. */
  #inAxisOrder(node: XdmNode, context: DynamicContext): XdmValue {
    const nodes = nodeListOnAxis(node, this.axis, this.#test.forTree(node.tree));
    return this.#passing(nodes, this.#conditionFrame(context));
  }

  /** The nodes the axis reaches from a node by index that pass the conditions, in the axis's order; with a position, only the node there. */
  #inAxisOrderAt(tree: Tree, index: number, context: DynamicContext): XdmValue {
    if (!this.#isIndexedAxis) return this.#inAxisOrder(XdmNode.of(tree, index), context);
    const { axis, position } = this;
    const nodes = axisIterator(tree, index, axis, this.#test.forTree(tree));
    const frame = this.#conditionFrame(context);
    if (position !== undefined) {
      const nth = this.#nthPassing(nodes, position, tree, frame);
      return nth === NO_NODE ? EMPTY_SEQUENCE : new SingletonSequence(XdmNode.of(tree, nth));
    }
    // Made with the first node found, as most steps find one or none, and `push` makes room for many.
    let found: number[] | undefined;
    for (let next = nodes.next(); next !== NO_NODE; next = nodes.next()) {
      if (!this.#matchesIndex(tree, next, frame)) continue;
      if (found === undefined) found = [next];
      else found.push(next);
    }
    return found === undefined ? EMPTY_SEQUENCE : nodeSequenceOf(tree, found);
  }

  /** The nodes of a list that pass the conditions, a frame moved from one to the next, or only the one at the step's position among them. */
  #passing(nodes: readonly XdmNode[], frame: DynamicContext): XdmValue {
    const passing = this.#hasChecks ? nodes.filter((node) => this.#passes(node, frame)) : nodes;
    if (this.position === undefined) return sequenceOf(passing);
    const nth = passing[this.position - 1];
    return nth === undefined ? EMPTY_SEQUENCE : new SingletonSequence(nth);
  }

  /** Whether a node the axis test lets through passes the test's refinement and every condition. */
  #passes(node: XdmNode, frame: DynamicContext): boolean {
    const refine = this.#test.refine;
    if (refine !== undefined && !refine(node)) return false;
    const conditions = this.#conditions;
    if (conditions.length === 0) return true;
    frame.moveToItem(node);
    for (const condition of conditions) if (!condition.effectiveBooleanValue(frame)) return false;
    return true;
  }

  /** Whether a node index passes, tested by index, with the frame moved to it for the conditions. */
  #matchesIndex(tree: Tree, node: number, frame: DynamicContext): boolean {
    if (!this.#hasChecks) return true;
    // A refinement asks of a node, which is made once, for the conditions too.
    if (this.#test.refine !== undefined) return this.#passes(XdmNode.of(tree, node), frame);
    frame.moveToNode(tree, node);
    for (const condition of this.#conditions) if (!condition.effectiveBooleanValue(frame)) return false;
    return true;
  }

  /** The indexes an axis iterator gives that pass, added to `found`. */
  #addPassing(nodes: NodeIterator, tree: Tree, frame: DynamicContext, found: number[]): void {
    for (let next = nodes.next(); next !== NO_NODE; next = nodes.next()) {
      if (this.#matchesIndex(tree, next, frame)) found.push(next);
    }
  }

  /** The index at a position, from 1, among those an axis iterator gives that pass, or NO_NODE. */
  #nthPassing(nodes: NodeIterator, position: number, tree: Tree, frame: DynamicContext): number {
    let count = 0;
    for (let next = nodes.next(); next !== NO_NODE; next = nodes.next()) {
      if (!this.#matchesIndex(tree, next, frame)) continue;
      count++;
      if (count === position) return next;
    }
    return NO_NODE;
  }

  override evaluateAsync(context: DynamicContext): Awaitable<XdmValue> {
    return this.selectFromAsync(contextNode(context), context);
  }

  /**
   * `selectFrom`, waiting for a condition or a predicate that may wait for a resource: the nodes
   * the axis reaches are listed, then each condition and predicate is asked of them in turn.
   */
  selectFromAsync(node: XdmNode, context: DynamicContext): Awaitable<XdmValue> {
    if (!this.isAsync) return this.selectFrom(node, context);
    clearSlots(this.#conditionSlots, context);
    const predicates: Predicate[] = this.#conditions.map((condition) => new ConditionPredicate(condition));
    if (this.position !== undefined) predicates.push(new PositionPredicate(this.position));
    predicates.push(...this.#predicates);
    let nodes: Awaitable<XdmValue> = this.#testedInAxisOrder(node);
    for (const predicate of predicates) nodes = after(nodes, (reached) => predicate.applyAsync(reached, context));
    // A reverse axis's predicates see its nodes nearest first.
    return this.#isReverse ? after(nodes, reversed) : nodes;
  }

  /** The nodes the axis reaches from a node that pass the test and its refinement, in the axis's order. */
  #testedInAxisOrder(node: XdmNode): XdmValue {
    const reached = nodeListOnAxis(node, this.axis, this.#test.forTree(node.tree));
    const refine = this.#test.refine;
    return sequenceOf(refine === undefined ? reached : reached.filter((other) => refine(other)));
  }
}
