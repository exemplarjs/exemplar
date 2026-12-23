import { type ExpandedName, type NameTable, NO_NAME, NodeKind, type Tree, type XdmNode } from '@exemplarjs/xdm';
import { copyString } from '@exemplarjs/xml/internal';
import { expandedKey } from '@exemplarjs/xpath/internal';
import { computeIfAbsent } from '@/runtime/core';
import {
  isSameName,
  type KeyCondition,
  type PatternTarget,
  type RoutedPattern,
  TREE_NODE_KIND,
} from '@/runtime/patterns/patterns';
import { type Transform } from '@/runtime/transform/transform';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { ATTRIBUTE, ELEMENT, NAMESPACE } = NodeKind;

/** The entries that can match a node, in order, and for each whether its key condition has already said that it does. */
export interface Candidates<Entry> {
  readonly entries: readonly Entry[];
  /** Undefined when no entry is a known match. */
  readonly knownMatches: readonly boolean[] | undefined;
}

/** What a router gives for a node that none of its entries can match. */
export const NO_ENTRIES: readonly never[] = [];

/** How many values of its attribute a route keeps candidates for; an attribute with more, such as an id, is not worth routing on. */
const MAX_ROUTED_VALUES = 1024;

/** How many names no entry names get routes of their own, because a key condition reads the name; later ones share one. */
const MAX_ROUTED_NAMES = 1024;

/** The longest attribute value a route keeps candidates for; an element with a longer one gets every candidate. */
const MAX_ROUTED_VALUE_LENGTH = 256;

/** The attribute most key conditions read, or undefined when none reads one. */
function mostFrequentAttribute(conditions: readonly KeyCondition[]): ExpandedName | undefined {
  const counts = new Map<string, number>();
  let most: ExpandedName | undefined;
  let maxCount = 0;
  for (const { attribute } of conditions) {
    if (attribute === undefined) continue;
    const key = expandedKey(attribute);
    const count = (counts.get(key) ?? 0) + 1;
    counts.set(key, count);
    if (count > maxCount) [most, maxCount] = [attribute, count];
  }
  return most;
}

/**
 * The entries that can match elements of one name, and, for each value of the attribute most of
 * their key conditions read, those of them an element with that value can still match. The first
 * element with a value asks each key condition; every later one gets the list kept for the value.
 *
 * A route with nothing to ask is itself the candidates for its name, none a known match, so that the
 * commonest lookup makes no further call.
 */
class PatternRoute<Entry extends RoutedPattern> implements Candidates<Entry> {
  readonly entries: readonly Entry[];
  readonly knownMatches = undefined;
  /** Whether `candidatesFor` is to be asked: some entry has a key condition, and the attribute has shown no more values than a route keeps. */
  isKeyed: boolean;
  /** Whether a condition it asks reads the element's name, so that it serves one name only. */
  readonly readsName: boolean;
  readonly #attribute: ExpandedName | undefined;
  /** For each entry, the key condition this route asks of it: the one on the route's attribute or on the name alone. */
  readonly #conditions: readonly (KeyCondition | undefined)[];
  /** The candidates by the attribute's value: undefined for an element without it, or when no condition reads one. */
  readonly #candidatesByValue = new Map<string | undefined, Candidates<Entry>>();

  constructor(entries: readonly Entry[]) {
    this.entries = entries;
    const attribute = mostFrequentAttribute(entries.flatMap((entry) => entry.keyConditions));
    const asksAbout = (condition: KeyCondition): boolean =>
      condition.attribute === undefined || isSameName(condition.attribute, attribute);
    this.#attribute = attribute;
    this.#conditions = entries.map((entry) => entry.keyConditions.find((condition) => asksAbout(condition)));
    this.isKeyed = this.#conditions.some((condition) => condition !== undefined);
    this.readsName = this.#conditions.some((condition) => condition?.readsName === true);
  }

  /** Stops asking key conditions: every element gets every entry, its matchers deciding. */
  stopAsking(): void {
    this.isKeyed = false;
    this.#candidatesByValue.clear();
  }

  /** The candidates for an element of the route's name, while the route is keyed. */
  candidatesFor(item: XdmNode, transform: Transform): Candidates<Entry> {
    const name = this.#attribute;
    const value = name === undefined ? undefined : item.attribute(name.localName, name.namespaceURI);
    if (value !== undefined && value.length > MAX_ROUTED_VALUE_LENGTH) return this;
    return this.#candidatesByValue.get(value) ?? this.#computeCandidates(value, item, transform);
  }

  /** Finds the candidates for a value from an element that has it, and keeps them; with no room left, the route stops asking. */
  #computeCandidates(value: string | undefined, item: XdmNode, transform: Transform): Candidates<Entry> {
    if (this.#candidatesByValue.size === MAX_ROUTED_VALUES) {
      this.stopAsking();
      return this;
    }
    const entries: Entry[] = [];
    const knownMatches: boolean[] = [];
    for (const [index, entry] of this.entries.entries()) {
      const condition = this.#conditions[index];
      if (condition?.matcher.matches(item, transform, undefined) === false) continue;
      entries.push(entry);
      knownMatches.push(condition?.isWholePattern === true);
    }
    const candidates = { entries, knownMatches: knownMatches.includes(true) ? knownMatches : undefined };
    // The key is a copy, so that it holds nothing of the tree it was read from.
    this.#candidatesByValue.set(value === undefined ? undefined : copyString(value), candidates);
    return candidates;
  }
}

/**
 * Entries that have patterns, such as template rules or the alternatives of key patterns, routed by
 * what a node is: its kind and, for an element, its name. `candidatesFor` goes one step further, to
 * the value of the attribute most of the entries test. Each list is made the first time a node asks
 * for it, so most nodes pass on a lookup or two. The entries keep their order.
 *
 * A route belongs to an element name, not to a name table, so trees with tables of their own share it. The names no
 * entry names share one route, so that a reused router does not grow with the vocabulary of the trees it is asked
 * about; only while a key condition reads the name does each get its own, up to `MAX_ROUTED_NAMES`.
 *
 * @example
 * const router = new PatternRouter(rules);
 * router.forNode(tree, node); // the rules that can match the node by its kind and name
 * router.candidatesFor(element, transform); // for `<p class="- topic/p ">`, those left by `*[contains(@class, ' topic/p ')]` and the like
 */
export class PatternRouter<Entry extends RoutedPattern> {
  readonly #entries: readonly Entry[];
  /** The routes of names by expanded key: those the entries name, and others while each needs its own. */
  readonly #routeByName = new Map<string, PatternRoute<Entry>>();
  /** The expanded keys of the names the entries name. */
  readonly #namedKeys: ReadonlySet<string>;
  /** The route the names no entry names share. */
  #otherNamesRoute: PatternRoute<Entry> | undefined;
  /** How many of those names have routes of their own. */
  #ownRouteCount = 0;
  /** The routes by name code, for the name table used last and for the others seen. */
  #nameTable: NameTable | undefined;
  #routeByCode: (PatternRoute<Entry> | undefined)[] = [];
  readonly #routesByNameTable = new WeakMap<NameTable, (PatternRoute<Entry> | undefined)[]>();
  readonly #candidatesByKind: (Candidates<Entry> | undefined)[] = [];

  constructor(entries: readonly Entry[]) {
    this.#entries = entries;
    this.#namedKeys = new Set(entries.flatMap(({ name }) => (name === undefined ? [] : [expandedKey(name)])));
  }

  /** The entries that can match a node of a tree, by its index, from its kind and name alone. */
  forNode(tree: Tree, node: number): readonly Entry[] {
    const kind = tree.kinds[node] as number;
    if (kind !== ELEMENT) return this.#candidatesOfKind(kind).entries;
    // The route is read here, as in `candidatesFor`, so that a lookup that finds it makes no call.
    const cachedRoute = tree.names === this.#nameTable ? this.#routeByCode[tree.nameCodes[node] as number] : undefined;
    return (cachedRoute ?? this.#findRoute(tree, node)).entries;
  }

  /** The entries a node can still match once its routing key has been read. */
  candidatesFor(item: XdmNode, transform: Transform): Candidates<Entry> {
    if (item.kind !== ELEMENT) return this.#candidatesOfKind(item.kind);
    const { tree, index } = item;
    const cachedRoute = tree.names === this.#nameTable ? this.#routeByCode[tree.nameCodes[index] as number] : undefined;
    const route = cachedRoute ?? this.#findRoute(tree, index);
    return route.isKeyed ? route.candidatesFor(item, transform) : route;
  }

  /** The entries that can match an attribute or namespace node, whose name is left to them. */
  forKind(kind: typeof ATTRIBUTE | typeof NAMESPACE): readonly Entry[] {
    return this.#candidatesOfKind(kind).entries;
  }

  /** The route of an element's name when the last lookup did not leave it at hand: in another name table, or not yet made. */
  #findRoute(tree: Tree, node: number): PatternRoute<Entry> {
    const { names } = tree;
    if (names !== this.#nameTable) {
      this.#nameTable = names;
      this.#routeByCode = computeIfAbsent(this.#routesByNameTable, names, () => []);
    }
    const code = tree.nameCodes[node] as number;
    this.#routeByCode[code] ??= this.#findOrCreateRoute(names.qName(code));
    return this.#routeByCode[code];
  }

  /** Finds or makes the route of a name. */
  #findOrCreateRoute(name: ExpandedName): PatternRoute<Entry> {
    const key = expandedKey(name);
    return this.#routeByName.get(key) ?? this.#createRoute(key, name);
  }

  /** Makes the route of a name not yet routed: its own when an entry names it or a condition reads it, else the shared one. */
  #createRoute(key: string, name: ExpandedName): PatternRoute<Entry> {
    if (this.#namedKeys.has(key))
      return this.#storeRoute(key, new PatternRoute(this.#filterEntries((entry) => canMatch(entry, ELEMENT, name))));
    const shared = (this.#otherNamesRoute ??= new PatternRoute(this.#candidatesOfKind(ELEMENT).entries));
    if (!shared.readsName || !shared.isKeyed) return shared;
    if (this.#ownRouteCount++ < MAX_ROUTED_NAMES) return this.#storeRoute(key, new PatternRoute(shared.entries));
    shared.stopAsking();
    return shared;
  }

  /** Keeps a route by its name's expanded key. */
  #storeRoute(key: string, route: PatternRoute<Entry>): PatternRoute<Entry> {
    this.#routeByName.set(key, route);
    return route;
  }

  /** The candidates for a node kind, none a known match; for elements, those that name none. */
  #candidatesOfKind(kind: number): Candidates<Entry> {
    return this.#candidatesByKind[kind] ?? this.#computeCandidatesOfKind(kind);
  }

  /** Finds the candidates for a node kind and keeps them; apart from the lookup, whose every call would pay for this function's closure. */
  #computeCandidatesOfKind(kind: number): Candidates<Entry> {
    const candidates = { entries: this.#filterEntries((entry) => canMatch(entry, kind)), knownMatches: undefined };
    this.#candidatesByKind[kind] = candidates;
    return candidates;
  }

  /** The entries a test accepts, in order; `NO_ENTRIES` when it accepts none. */
  #filterEntries(accepts: (entry: Entry) => boolean): readonly Entry[] {
    const entries = this.#entries.filter((entry) => accepts(entry));
    return entries.length === 0 ? NO_ENTRIES : entries;
  }
}

/** Whether a pattern can match nodes of a kind, and of a name when they are elements, by those alone. */
export function canMatch(target: PatternTarget, kind: number, name?: ExpandedName): boolean {
  if (target.kind > 0 && target.kind !== kind) return false;
  if (target.kind === TREE_NODE_KIND && (kind === ATTRIBUTE || kind === NAMESPACE)) return false;
  return target.name === undefined || isSameName(target.name, name);
}

/**
 * The elements of a tree some patterns can match, in document order, when every pattern names its
 * element; undefined when one can match other nodes, which only a walk of the whole tree finds.
 */
export function findNamedElements(patterns: readonly PatternTarget[], tree: Tree): Int32Array | undefined {
  const names = new Set<number>();
  for (const { kind, name } of patterns) {
    if (kind !== ELEMENT || name === undefined) return undefined;
    const nameCode = tree.names.lookup(name.namespaceURI, name.localName);
    if (nameCode !== NO_NAME) names.add(nameCode);
  }
  return tree.findElementsByNames([...names]);
}
