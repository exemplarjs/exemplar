import { describe, expect, it } from 'vitest';
import { inOrder, labelsIn } from './ordered-trees.ts';
import { type Regime, REGIMES } from './regimes.ts';

/** Makes an expression of nodes from another, for the same context node. */
type Join = (nodes: string) => string;

/** What a path starts from: one node, several in order, nested, out of order or repeated, and none. */
const STARTS = ['/r', '.', '/r/x', '//x', '(/r/x[2], /r/x[1])', '(/r/x[1], /r/x[1])', '/r/x[1]/@n', '/r/none'];

/** Expressions that give nodes in document order from one node, on their own. */
const PARTS = [
  '.',
  'y',
  'y[1]',
  '(y | z)',
  '@n',
  '..',
  './/y',
  './/y[1]',
  './/y[last()]',
  './/y[position() > 1]',
  './/@n',
  './/@*[1]',
  './/@n[. > 5]',
  '..//y[1]',
  '..//@n',
  'x//y[1]',
  'x//@n',
  'ancestor::*',
  'preceding::y',
  './/text()',
  './/y[1]/@n',
];

/** The ways an expression can join, pick from or pass on the nodes of another. */
const JOINS: Readonly<Record<string, Join>> = {
  'a map over nodes out of order': (nodes) => `(x[2], x[1]) ! (${nodes})`,
  'a map over a node twice': (nodes) => `(., .) ! (${nodes})`,
  'a map over one node': (nodes) => `. ! (${nodes})`,
  'a map over nested nodes': (nodes) => `descendant-or-self::* ! (${nodes})`,
  'a map from the nodes': (nodes) => `(${nodes}) ! (., ..)`,
  'a map from the nodes to themselves': (nodes) => `(${nodes}) ! .`,
  'a for over nodes out of order': (nodes) => `for $x in (x[2], x[1]) return $x/(${nodes})`,
  'a for with a body that is the same each time': (nodes) => `for $i in (1, 2) return (${nodes})`,
  'a for that repeats the nodes': (nodes) => `for $i in (1, 2), $node in (${nodes}) return $node`,
  'a for that repeats each node': (nodes) => `for $node in (${nodes}), $i in (1, 2) return $node`,
  'a for over the nodes in reverse': (nodes) => `for $node in reverse((${nodes})) return $node`,
  'a let of joined nodes': (nodes) => `let $found := (x[2], x[1]) ! (${nodes}) return $found`,
  'a let read twice': (nodes) => `let $found := (${nodes}) return for $i in (1, 2) return $found`,
  'an if': (nodes) => `if (true()) then (x[2], x[1]) ! (${nodes}) else (${nodes})`,
  'a filter that keeps all': (nodes) => `((x[2], x[1]) ! (${nodes}))[true()]`,
  'a filter by position': (nodes) => `((., x) ! (${nodes}))[position() < 4]`,
  'one position': (nodes) => `((., x) ! (${nodes}))[2]`,
  'a treat as': (nodes) => `((x[2], x[1]) ! (${nodes})) treat as node()*`,
  'a sequence': (nodes) => `x[2]/(${nodes}), x[1]/(${nodes}), ${nodes}`,
  'a union': (nodes) => `x[2]/(${nodes}) | (${nodes})`,
  'a difference': (nodes) => `((x[2], x[1]) ! (${nodes})) except y`,
  'a reversed sequence': (nodes) => `reverse((${nodes}))`,
  'a function given the nodes': (nodes) => `function($found) { $found, $found }((${nodes}))`,
  'a function called for each node': (nodes) => `for-each((x[2], x[1]), function($x) { $x/(${nodes}) })`,
  'an array': (nodes) => `array { (x[2], x[1]) ! (${nodes}) }?*`,
};

/** Paths that read a path's nodes by position or by count, with what they give of the labels of its nodes. */
const READERS: Readonly<Record<string, readonly [read: Join, expected: (labels: string[]) => string[]]>> = {
  count: [(path) => `count(${path})`, (labels) => [String(labels.length)]],
  exists: [(path) => `exists(${path})`, (labels) => [String(labels.length > 0)]],
  'the first node': [(path) => `(${path})[1]`, (labels) => labels.slice(0, 1)],
  'the second node': [(path) => `(${path})[2]`, (labels) => labels.slice(1, 2)],
  'the last node': [(path) => `(${path})[last()]`, (labels) => labels.slice(-1)],
  head: [(path) => `head(${path})`, (labels) => labels.slice(0, 1)],
  'the rest': [(path) => `(${path})[position() > 1]`, (labels) => labels.slice(1)],
  reverse: [(path) => `reverse(${path})`, (labels) => labels.toReversed()],
  'a for over the path': [(path) => `for $node in ${path} return $node`, (labels) => labels],
  'a further step': [(path) => `(${path})/.`, (labels) => labels],
  positions: [(path) => `(${path})/position()`, (labels) => labels.map((_, index) => String(index + 1))],
};

/**
 * The paths that give other nodes than the spec's own definition of `start/(step)`: the nodes of `start ! (step)`, which
 * puts none in order, sorted here with each kept once (XPath §3.3.1.1).
 */
async function wrongPaths(regime: Regime, starts: readonly string[], steps: readonly string[]): Promise<unknown[]> {
  const wrong: unknown[] = [];
  for (const start of starts) {
    for (const step of steps) {
      const expected = inOrder(await labelsIn(regime, `${start} ! (${step})`));
      const actual = await labelsIn(regime, `${start}/(${step})`);
      if (actual.join(' ') !== expected.join(' ')) wrong.push({ path: `${start}/(${step})`, actual, expected });
    }
  }
  return wrong;
}

describe.each(REGIMES)('a path gives nodes in document order, each once, $name', (regime) => {
  it('where its last step is a part alone', async () => {
    expect(await wrongPaths(regime, STARTS, PARTS)).toEqual([]);
  });

  describe.each(Object.entries(JOINS))('where its last step is %s', (_name, join) => {
    it('from each start, of each part', async () => {
      const steps = PARTS.map((part) => join(part));
      expect(await wrongPaths(regime, STARTS, steps)).toEqual([]);
    });

    it('of each other join', async () => {
      const joined = Object.values(JOINS).flatMap((other) => [other('.//y[1]'), other('.//@n')]);
      const steps = joined.map((nodes) => join(nodes));
      expect(await wrongPaths(regime, ['/r', '/r/x'], steps)).toEqual([]);
    });
  });

  it.each(Object.entries(READERS))('as %s reads them', async (_name, [read, expectedOf]) => {
    const wrong: unknown[] = [];
    const steps = Object.values(JOINS).flatMap((join) => [join('.//y[1]'), join('.//@n')]);
    for (const step of steps) {
      const joined = await labelsIn(regime, `/r ! (${step})`);
      const expected = expectedOf(inOrder(joined));
      const path = read(`/r/(${step})`);
      const actual = await labelsIn(regime, path);
      if (actual.join(' ') !== expected.join(' ')) wrong.push({ path, actual, expected });
    }
    expect(wrong).toEqual([]);
  });
});

/** Nodes of every kind, of two trees: roots, elements in and beside each other, and nodes with nothing in them. */
const NODES_BEFORE = [
  '/',
  '/r/x[1]',
  '/r/x[1]/x',
  '/r/x[2]',
  '/r/@n',
  '/r/namespace::xml',
  '(//text())[1]',
  '$other/r/x[2]',
];

/** Steps after `//`. */
const STEPS_WITHIN = ['@n', '@*', '@*[1]', '@*[last()]', '@n[. > 5]', 'y', 'y[1]', 'node()'];

/** Every sequence of up to three of the nodes, a node perhaps more than once. */
const SEQUENCES = NODES_BEFORE.flatMap((first) => [
  [first],
  ...NODES_BEFORE.flatMap((second) => [[first, second], ...NODES_BEFORE.map((third) => [first, second, third])]),
]);

describe.each(REGIMES)('// from any nodes gives nodes in document order, each once, $name', (regime) => {
  it.each(STEPS_WITHIN)('before %s', async (step) => {
    const wrong: unknown[] = [];
    // What `//` is short for (XPath §3.3.5), applied to each node on its own.
    const withinEach = new Map<string, string[]>();
    for (const node of NODES_BEFORE)
      withinEach.set(node, await labelsIn(regime, `${node} ! (descendant-or-self::node()/${step})`));
    for (const nodes of SEQUENCES) {
      const path = `(${nodes.join(', ')})//${step}`;
      const expected = inOrder(nodes.flatMap((node) => withinEach.get(node) ?? []));
      const actual = await labelsIn(regime, path);
      if (actual.join(' ') !== expected.join(' ')) wrong.push({ path, actual, expected });
    }
    expect(wrong).toEqual([]);
  });
});
