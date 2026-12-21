import { isNode, NodeKind, type XdmItem, type XdmNode } from '@exemplarjs/xdm';
import { predicateMatches } from '@exemplarjs/xpath/internal';
import type { Recovery } from '@/errors';
import type { Transform } from '@/runtime/transform/transform';
import type { NodePattern } from './node-patterns.ts';
import { type LocalVariables, Matcher, type OriginTest } from './patterns.ts';
import { PredicateMatcher } from './predicate-tests.ts';

// Module-level constants, so V8 can inline them; an imported binding is read again on every use.
const { DOCUMENT } = NodeKind;

/** A matcher that every item passes. */
class AnyItemMatcher extends Matcher {
  matches(): boolean {
    return true;
  }
}

export const ANY_ITEM_MATCHER: Matcher = new AnyItemMatcher();

/** The test of `/`, which gives a document node from any origin. */
class DocumentTest implements OriginTest {
  reachesFrom(node: XdmNode): boolean {
    return node.kind === DOCUMENT;
  }
}

export const DOCUMENT_TEST: OriginTest = new DocumentTest();

/** `.[predicate]...`: any item for which every predicate holds, as the item alone; a node a step selects alone too. */
export class PredicatePatternMatcher extends PredicateMatcher {
  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    const focus = this.focus.on(item, transform, variables);
    for (const predicate of this.predicates) if (!predicateMatches(predicate.evaluate(focus), 1)) return false;
    return true;
  }
}

/** A pattern of nodes: a node that its last part matches from anywhere. */
export class NodePatternMatcher extends Matcher {
  readonly pattern: NodePattern;

  constructor(pattern: NodePattern) {
    super();
    this.pattern = pattern;
  }

  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    return isNode(item) && this.pattern.matches(item, undefined, transform, variables);
  }
}

/** An item that any of some alternatives match. */
export class AnyAlternativeMatcher extends Matcher {
  readonly alternatives: readonly Matcher[];

  constructor(alternatives: readonly Matcher[]) {
    super();
    this.alternatives = alternatives;
  }

  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    for (const alternative of this.alternatives) if (alternative.matches(item, transform, variables)) return true;
    return false;
  }
}

/** A matcher for which an error raised while matching means the item does not match (XSLT §5.5.4). */
export class RecoveringMatcher extends Matcher {
  readonly matcher: Matcher;
  readonly recovery: Recovery;

  constructor(matcher: Matcher, recovery: Recovery) {
    super();
    this.matcher = matcher;
    this.recovery = recovery;
  }

  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    try {
      return this.matcher.matches(item, transform, variables);
    } catch (error) {
      return transform.recoverFrom(error, this.recovery, false);
    }
  }
}

/** A matcher that makes the item it is asked about the one `current()` gives while it matches; patterns never wait, so it is put back at once. */
export class CurrentItemMatcher extends Matcher {
  readonly matcher: Matcher;

  constructor(matcher: Matcher) {
    super();
    this.matcher = matcher;
  }

  matches(item: XdmItem, transform: Transform, variables: LocalVariables): boolean {
    const outer = transform.matchedItem;
    transform.matchedItem = item;
    try {
      return this.matcher.matches(item, transform, variables);
    } finally {
      transform.matchedItem = outer;
    }
  }
}
