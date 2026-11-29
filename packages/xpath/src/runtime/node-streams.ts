import {
  ANY_NAME,
  type NodeIterator,
  NO_NAME,
  NO_NODE,
  NodeKind,
  type NodeTest,
  SEVERAL_CODES,
  type Tree,
  type XdmItem,
  XdmNode,
} from '@exemplarjs/xdm';
import {
  anyAttributeMatches,
  attributeNameCode,
  attributePasses,
  countAttributesMatching,
} from '@exemplarjs/xdm/internal';
import type { QName } from '@exemplarjs/xml';
import type { DynamicContext } from './dynamic-context.ts';
import { isStringValueStream, type ItemStream } from './item-streams.ts';

const { ATTRIBUTE } = NodeKind;

/** The nodes an axis iterator gives, each made as it is asked for; counted without making them. */
export class AxisStream implements ItemStream {
  readonly #tree: Tree;
  readonly #nodes: NodeIterator;

  constructor(tree: Tree, nodes: NodeIterator) {
    this.#tree = tree;
    this.#nodes = nodes;
  }

  next(): XdmItem | undefined {
    const node = this.#nodes.next();
    return node === NO_NODE ? undefined : XdmNode.of(this.#tree, node);
  }

  advanceFocus(frame: DynamicContext): boolean {
    const node = this.#nodes.next();
    if (node === NO_NODE) return false;
    frame.moveToNode(this.#tree, node);
    return true;
  }

  nextStringValue(): string | undefined {
    const node = this.#nodes.next();
    return node === NO_NODE ? undefined : this.#tree.stringValue(node);
  }

  skip(): boolean {
    return this.#nodes.next() !== NO_NODE;
  }

  count(): number {
    let count = 0;
    while (this.#nodes.next() !== NO_NODE) count++;
    return count;
  }
}

/** The nodes of a list of node indexes, each made as it is asked for; counted without making them. */
export class IndexListStream implements ItemStream {
  readonly #tree: Tree;
  readonly #indexes: readonly number[];
  #index = 0;

  constructor(tree: Tree, indexes: readonly number[]) {
    this.#tree = tree;
    this.#indexes = indexes;
  }

  next(): XdmItem | undefined {
    const node = this.#indexes[this.#index++];
    return node === undefined ? undefined : XdmNode.of(this.#tree, node);
  }

  advanceFocus(frame: DynamicContext): boolean {
    const node = this.#indexes[this.#index++];
    if (node === undefined) return false;
    frame.moveToNode(this.#tree, node);
    return true;
  }

  nextStringValue(): string | undefined {
    const node = this.#indexes[this.#index++];
    return node === undefined ? undefined : this.#tree.stringValue(node);
  }

  skip(): boolean {
    return this.#indexes[this.#index++] !== undefined;
  }

  count(): number {
    const left = this.#indexes.length - this.#index;
    this.#index = this.#indexes.length;
    return Math.max(left, 0);
  }
}

/** A test of a node by its name alone, asked before the node is made. */
export type NameTest = (name: QName) => boolean;

/** How many entries a run of attribute indexes takes: its first index and the index after its last. */
const RUN_LENGTH = 2;

/** No runs, for a stream whose runs come from an iterator of elements. */
const NO_RUNS: readonly number[] = [];

/** Whether any attribute in runs of attribute indexes, pairs of a first index and the one after the last, passes a test. */
export function anyAttributeInRunsMatches(tree: Tree, runs: readonly number[], test: NodeTest): boolean {
  const code = attributeNameCode(tree, test);
  for (let index = 0; index < runs.length; index += RUN_LENGTH)
    if (anyAttributeMatches(tree, runs[index] as number, runs[index + 1] as number, test, code)) return true;
  return false;
}

/**
 * The attributes that pass a test, read in runs of attribute indexes as the stream is read, each
 * made as it is asked for, and counted without making them. The runs come from a list of pairs (a
 * first index and the index after the last), or from an iterator of elements, one run for each:
 * the last step of a chain of steps, as `@person` in `buyer/@person`, reads its runs so.
 */
export class AttributeStream implements ItemStream {
  readonly #tree: Tree;
  readonly #test: NodeTest;
  /** The name code the test compares with, as `attributeNameCode` gives it. */
  readonly #nameCode: number;
  /** The runs as pairs, when they come from a list; else empty. */
  readonly #runs: readonly number[];
  /** The elements whose attributes are the runs, when they come from an iterator; else undefined. */
  readonly #elements: NodeIterator | undefined;
  /** The expanded name of an exact name test, which an element's attribute run is cut to; else ANY_NAME. */
  readonly #exactExpandedName: number;
  /** Where the next pair is in `#runs`. */
  #runIndex = 0;
  #nextAttribute = 0;
  #limit = 0;

  /** The attributes that pass a test in runs: pairs of a first index and the one after the last, or the attributes of each element of an iterator. */
  constructor(tree: Tree, runs: readonly number[] | NodeIterator, test: NodeTest) {
    this.#tree = tree;
    this.#test = test;
    this.#nameCode = attributeNameCode(tree, test);
    // A test no attribute can pass reads no runs at all.
    const matchesNone = this.#nameCode === NO_NAME;
    const runsIsList = Array.isArray(runs);
    this.#runs = runsIsList && !matchesNone ? runs : NO_RUNS;
    this.#elements = runsIsList || matchesNone ? undefined : (runs as NodeIterator);
    this.#exactExpandedName = test.kind === ATTRIBUTE ? test.name : ANY_NAME;
  }

  next(): XdmItem | undefined {
    const attribute = this.#nextMatch();
    return attribute === NO_NODE ? undefined : new XdmNode(this.#tree, ATTRIBUTE, attribute);
  }

  nextStringValue(): string | undefined {
    const attribute = this.#nextMatch();
    return attribute === NO_NODE ? undefined : this.#tree.attributeValue(attribute);
  }

  skip(): boolean {
    return this.#nextMatch() !== NO_NODE;
  }

  advanceFocus(frame: DynamicContext): boolean {
    const attribute = this.#nextMatch();
    if (attribute === NO_NODE) return false;
    frame.moveToAttribute(this.#tree, attribute);
    return true;
  }

  count(): number {
    let count = 0;
    do count += countAttributesMatching(this.#tree, this.#nextAttribute, this.#limit, this.#test, this.#nameCode);
    while (this.#nextRun());
    this.#nextAttribute = this.#limit;
    return count;
  }

  /** The index of the next attribute that passes, or NO_NODE. */
  #nextMatch(): number {
    const tree = this.#tree;
    const code = this.#nameCode;
    const names = tree.attributeNames;
    do {
      while (this.#nextAttribute < this.#limit) {
        const attribute = this.#nextAttribute++;
        if (code === ANY_NAME || names[attribute] === code) return attribute;
        if (code === SEVERAL_CODES && attributePasses(tree, attribute, this.#test)) return attribute;
      }
    } while (this.#nextRun());
    return NO_NODE;
  }

  /** Moves to the next run, from the list or from the next element; false when there is none. */
  #nextRun(): boolean {
    const elements = this.#elements;
    if (elements !== undefined) {
      const element = elements.next();
      if (element === NO_NODE) return false;
      const tree = this.#tree;
      if (this.#exactExpandedName === ANY_NAME) {
        this.#nextAttribute = tree.firstAttribute(element);
        this.#limit = tree.attributeLimit(element);
        return true;
      }
      // An element has at most one attribute of a name, so its run is cut to that one.
      const attribute = tree.findAttribute(element, this.#exactExpandedName);
      this.#nextAttribute = attribute;
      this.#limit = attribute === NO_NODE ? NO_NODE : attribute + 1;
      return true;
    }
    const runs = this.#runs;
    if (this.#runIndex >= runs.length) return false;
    this.#nextAttribute = runs[this.#runIndex] as number;
    this.#limit = runs[this.#runIndex + 1] as number;
    this.#runIndex += RUN_LENGTH;
    return true;
  }
}

/** The attributes in runs of attribute indexes that pass a test and whose names pass a test of names, each made as it is asked for. */
export class NamedAttributeStream implements ItemStream {
  readonly #tree: Tree;
  readonly #runs: readonly number[];
  readonly #test: NodeTest;
  /** The name code the test compares with, as `attributeNameCode` gives it. */
  readonly #nameCode: number;
  readonly #matchesName: NameTest;
  #runIndex = 0;
  #nextAttribute: number;

  constructor(tree: Tree, runs: readonly number[], test: NodeTest, matchesName: NameTest) {
    this.#tree = tree;
    this.#runs = runs;
    this.#test = test;
    this.#matchesName = matchesName;
    this.#nameCode = attributeNameCode(tree, test);
    this.#nextAttribute = runs[0] ?? 0;
  }

  next(): XdmItem | undefined {
    const runs = this.#runs;
    const tree = this.#tree;
    const matchesName = this.#matchesName;
    const code = this.#nameCode;
    const names = tree.attributeNames;
    while (this.#runIndex < runs.length) {
      const limit = runs[this.#runIndex + 1] as number;
      while (this.#nextAttribute < limit) {
        const attribute = this.#nextAttribute++;
        const passesTest =
          code === ANY_NAME ||
          names[attribute] === code ||
          (code === SEVERAL_CODES && attributePasses(tree, attribute, this.#test));
        if (passesTest && matchesName(tree.attributeName(attribute))) return new XdmNode(tree, ATTRIBUTE, attribute);
      }
      this.#runIndex += RUN_LENGTH;
      this.#nextAttribute = runs[this.#runIndex] ?? 0;
    }
    return undefined;
  }
}

/** The string value of the first node of a stream of nodes, read from the tree where the stream can. */
export function firstStringValue(nodes: ItemStream): string | undefined {
  if (isStringValueStream(nodes)) return nodes.nextStringValue();
  return (nodes.next() as XdmNode | undefined)?.stringValue;
}

/** The indexes of an iterator that pass a test. */
export class FilteredNodeIterator implements NodeIterator {
  readonly #nodes: NodeIterator;
  readonly #passes: (node: number) => boolean;

  constructor(nodes: NodeIterator, passes: (node: number) => boolean) {
    this.#nodes = nodes;
    this.#passes = passes;
  }

  next(): number {
    for (let node = this.#nodes.next(); node !== NO_NODE; node = this.#nodes.next())
      if (this.#passes(node)) return node;
    return NO_NODE;
  }
}

/** The items of a stream that pass a test. */
export class FilteredStream implements ItemStream {
  readonly #source: ItemStream;
  readonly #keep: (item: XdmItem) => boolean;

  constructor(source: ItemStream, keep: (item: XdmItem) => boolean) {
    this.#source = source;
    this.#keep = keep;
  }

  next(): XdmItem | undefined {
    for (let item = this.#source.next(); item !== undefined; item = this.#source.next()) {
      if (this.#keep(item)) return item;
    }
    return undefined;
  }
}
