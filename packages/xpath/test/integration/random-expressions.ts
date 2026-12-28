import { fc } from '@fast-check/vitest';
import { awaited } from './fixtures.ts';

/**
 * An expression written twice: as it is, and with every part hidden from the compiler. A hidden part is what `$same`
 * of `ordered-trees.ts` gives back, a function the compiler knows nothing of, so that no part's type or form can
 * change how another is evaluated. The two mean the same: `(x)/(y)` and `$same(($same(x))/($same(y)))`.
 */
interface WrittenExpression {
  readonly plain: string;
  readonly hidden: string;
}

type Expressions = fc.Arbitrary<WrittenExpression>;

/** Hides an expression from the compiler. */
const hide = (expression: string): string => `$same(${expression})`;

/** Writes an expression from its text and its parts, itself a part that is hidden in another. */
function write(texts: TemplateStringsArray, ...parts: readonly WrittenExpression[]): WrittenExpression {
  const plain = parts.map((part) => part.plain);
  const hidden = parts.map((part) => part.hidden);
  return { plain: String.raw({ raw: texts }, ...plain), hidden: hide(String.raw({ raw: texts }, ...hidden)) };
}

/** Text that is no expression itself, as an operator or a step is, and so is the same in both. */
function text(...choices: readonly string[]): Expressions {
  return fc.constantFrom(...choices).map((choice) => ({ plain: choice, hidden: choice }));
}

/** A whole expression with no parts. */
function whole(...choices: readonly string[]): Expressions {
  return text(...choices).map((choice) => write`${choice}`);
}

/** A step with a predicate, a part of a path and so no expression to hide. */
const withTest = (step: WrittenExpression, test: WrittenExpression): WrittenExpression => ({
  plain: `${step.plain}[${test.plain}]`,
  hidden: `${step.hidden}[${test.hidden}]`,
});

/** `from//step`, whose hidden form is written as the steps `//` is short for (XPath §3.3.5), each on its own. */
function writeWithin(from: WrittenExpression, step: WrittenExpression): WrittenExpression {
  const within = write`(${from})/descendant-or-self::node()`;
  return { plain: write`(${from})//${step}`.plain, hidden: write`${within}/${step}`.hidden };
}

/** Steps; none finds a document, as those of both trees have one label. */
const STEP = text(
  '*',
  '@n',
  '@*',
  'parent::*',
  'ancestor-or-self::*',
  'descendant::y',
  'descendant-or-self::*',
  'x',
  'y',
  'text()',
  'self::x',
  'following-sibling::*',
  'preceding-sibling::*',
  'following::y',
  'preceding::*',
  'namespace::xml'
);

/** Steps written after `//`, and what may come before it that is not a random expression. */
const STEP_WITHIN = text('y', '*', '@n', '@*', 'text()', '(x | y)');
const DOCUMENT = whole('/', '$tree', '$other');

/** How deep expressions nest, counted over every kind. */
const NESTING = { maxDepth: 4, depthSize: 'small', depthIdentifier: fc.createDepthIdentifier() } as const;

/** The random expressions of each kind; none raises an error. */
// A type, not an interface, as `fc.letrec` reads its keys.
type Kinds = {
  /** Nodes of two trees, in any order and perhaps repeated. */
  nodes: WrittenExpression;
  /** One number. */
  number: WrittenExpression;
  /** One boolean. */
  condition: WrittenExpression;
};

/** Random expressions of nodes, for the context and variables of `ordered-trees.ts`. */
export const { nodes: nodeExpression } = fc.letrec<Kinds>((tie) => {
  const nodes = tie('nodes');
  const number = tie('number');
  const condition = tie('condition');
  const test = fc.oneof(whole('1', '2', 'last()', 'position() > 1'), number, condition);
  const before = fc.oneof({ weight: 3, arbitrary: nodes }, { weight: 1, arbitrary: DOCUMENT });

  /** An expression of two parts that are nodes. */
  const ofTwo = (writeBoth: (first: WrittenExpression, second: WrittenExpression) => WrittenExpression): Expressions =>
    fc.tuple(nodes, nodes).map(([first, second]) => writeBoth(first, second));

  const leaves = fc.oneof(
    whole('.', '/r', '/r/x', 'reverse(*)', '(*, .)', '(., .)', '$other/r/x'),
    STEP.map((step) => write`${step}`)
  );
  const paths = fc.oneof(
    ofTwo((from, step) => write`(${from})/(${step})`),
    fc.tuple(nodes, STEP, test).map(([from, step, kept]) => write`(${from})/${step}[${kept}]`),
    fc.tuple(before, STEP_WITHIN).map(([from, step]) => writeWithin(from, step)),
    fc.tuple(before, STEP_WITHIN, test).map(([from, step, kept]) => writeWithin(from, withTest(step, kept)))
  );
  const joins = fc.oneof(
    ofTwo((from, body) => write`(${from}) ! (${body})`),
    ofTwo((from, body) => write`(for $node in (${from}) return $node/(${body}))`),
    nodes.map((repeated) => write`(for $i in (1, 2) return (${repeated}))`),
    nodes.map((repeated) => write`(for $node in (${repeated}), $i in (1, 2) return $node)`),
    ofTwo((from, body) => write`for-each((${from}), function($node) { $node/(${body}) })`),
    ofTwo((first, second) => write`(${first}, ${second})`),
    fc
      .tuple(nodes, text('union', 'intersect', 'except'), nodes)
      .map(([first, operator, second]) => write`((${first}) ${operator} (${second}))`)
  );
  const others = fc.oneof(
    fc.tuple(nodes, test).map(([filtered, kept]) => write`(${filtered})[${kept}]`),
    ofTwo((bound, body) => write`(let $found := (${bound}) return ($found/(${body}), $found))`),
    fc
      .tuple(condition, nodes, nodes)
      .map(([tested, first, second]) => write`(if (${tested}) then (${first}) else (${second}))`),
    fc
      .tuple(text('reverse', 'head', 'tail', 'innermost', 'outermost'), nodes)
      .map(([name, argument]) => write`${name}((${argument}))`),
    nodes.map((passed) => write`((${passed}) treat as node()*)`),
    nodes.map((passed) => write`array { ${passed} }?*`),
    ofTwo((from, body) => write`function($nodes) { $nodes/(${body}) }((${from}))`),
    nodes.map(({ plain, hidden }) => ({ plain: awaited(plain), hidden: hide(awaited(hidden)) }))
  );

  return {
    nodes: fc.oneof(
      NESTING,
      { weight: 2, arbitrary: leaves },
      { weight: 3, arbitrary: paths },
      { weight: 3, arbitrary: joins },
      { weight: 1, arbitrary: others }
    ),
    number: fc.oneof(
      NESTING,
      whole('1', '2', '3', 'last()', 'position()', 'last() - 1'),
      nodes.map((counted) => write`count(${counted})`),
      nodes.map((added) => write`sum((${added})/@n)`)
    ),
    condition: fc.oneof(
      NESTING,
      whole('true()', '@n > 5', '*', "@id = 'c'", 'position() = last()', 'position() mod 2 = 1'),
      fc.tuple(text('exists', 'empty', 'not', 'boolean'), nodes).map(([name, tested]) => write`${name}((${tested}))`),
      fc
        .tuple(number, text('=', '!=', '<', '>='), number)
        .map(([left, operator, right]) => write`${left} ${operator} ${right}`),
      fc
        .tuple(nodes, text('=', '!=', '<', '>='), number)
        .map(([left, operator, right]) => write`(${left})/@n ${operator} ${right}`),
      fc.tuple(nodes, text('=', '!='), nodes).map(([left, operator, right]) => write`(${left}) ${operator} (${right})`),
      fc
        .tuple(condition, text('and', 'or'), condition)
        .map(([left, operator, right]) => write`((${left}) ${operator} (${right}))`),
      fc
        .tuple(text('some', 'every'), nodes, condition)
        .map(([quantifier, from, tested]) => write`(${quantifier} $node in (${from}) satisfies $node ! (${tested}))`)
    ),
  };
});
