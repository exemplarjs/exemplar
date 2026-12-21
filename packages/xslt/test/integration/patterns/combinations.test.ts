import {
  matchedByEach,
  NODES_OF_DOCUMENT,
  NODES_OF_FRAGMENTS,
  NODES_OF_TREE,
  selectedByEach,
} from '@test/helpers/patterns';
import { describe, expect, it } from 'vitest';

/** Predicates of each form: a condition, a literal position, the last, one that reads the position and one that may be a number. */
const PREDICATES = ['[@lang]', '[1]', '[2]', '[last()]', '[position() = 2]', '[$one]'];

/**
 * Shapes of patterns, each tried with every step in place of FIRST, OTHER and LATER. A step in braces starts a path in
 * parentheses, so it has the meaning a first step has (XSLT §5.5.3).
 */
const STEP_SHAPES = [
  'FIRST',
  ...PREDICATES.map((predicate) => `FIRST${predicate}`),
  ...PREDICATES.flatMap((first) => PREDICATES.map((second) => `FIRST${first}${second}`)),
];

const PATH_SHAPES = [
  'FIRST/LATER',
  'FIRST//LATER',
  ...PREDICATES.map((predicate) => `FIRST/LATER${predicate}`),
  'FIRST//LATER[1]',
  'FIRST[1]/LATER[last()]',
  'FIRST[@lang]/LATER[$one]',
  'FIRST/LATER/para',
  'FIRST/LATER//text()',
  'FIRST/sec/LATER[1]',
  'FIRST/({LATER} | {para})',
  'FIRST/({LATER} except {para})',
  'FIRST/({sec} intersect {LATER})',
  'FIRST/({LATER} | {para})[1]',
  'FIRST/({LATER} except {para}[1])[last()]',
  'FIRST/({LATER} | {sec})/para',
];

const OPERATOR_SHAPES = [
  'FIRST | OTHER',
  'FIRST except OTHER',
  'FIRST intersect OTHER',
  'FIRST/para except OTHER',
  'FIRST except OTHER/para',
  'FIRST//para except OTHER/para',
  'FIRST except (OTHER except FIRST)',
  '(FIRST | OTHER)/para',
  '(FIRST | OTHER)[@lang]',
];

/** Shapes that count a position among the nodes a group selects. */
const POSITIONED_SHAPES = [
  ...PREDICATES.map((predicate) => `(FIRST)${predicate}`),
  '(FIRST | OTHER)[1]',
  '(FIRST | OTHER)[last()]',
  '(FIRST except OTHER)[1]',
  '(FIRST intersect OTHER)[last()]',
  '(FIRST/para | OTHER)[last()]',
  '((FIRST | OTHER)[1] | OTHER)[last()]',
];

/** Steps on each axis a pattern may use, with each form of node test. */
const STEPS = [
  'sec',
  'para',
  '*',
  '*:para',
  'node()',
  'text()',
  'element(para)',
  'comment()',
  'processing-instruction(pi)',
  '@lang',
  '@*',
  '@node()',
  'namespace::p',
  'document-node()',
  'child::document-node()',
  'self::sec',
  'self::node()',
  'self::attribute()',
  'descendant::para',
  'descendant::node()',
  'descendant-or-self::*',
  'descendant-or-self::node()',
];

/** What a pattern may start from instead of a step. */
const STARTS = ['(/)', '$paras', `id('s1')`];

/** One step of each kind, to put beside every other. */
const OTHER_STEPS = ['para', 'node()', '@lang', 'namespace::p', 'document-node()', 'self::node()', 'descendant::para'];

/** A step in braces, which starts a path in parentheses. */
const FIRST_IN_PARENTHESES = /\{([^\}]*)\}/gv;

/** A shape with steps in place of FIRST, OTHER and LATER. */
function fill(shape: string, first: string, other: string, later: string): string {
  return shape.replaceAll('FIRST', first).replaceAll('OTHER', other).replaceAll('LATER', later);
}

/** Every pattern of a shape, with the expression that says what it selects, given what a first step means. */
function patternsOf(
  shape: string,
  firsts: readonly string[],
  others: readonly string[],
  expressionOf: (step: string, predicates: string) => string
): { patterns: string[]; expressions: string[] } {
  const patterns: string[] = [];
  const expressions: string[] = [];
  const laters = shape.includes('LATER') ? STEPS : [''];
  for (const first of firsts) {
    for (const other of shape.includes('OTHER') ? others : ['']) {
      for (const later of laters) {
        patterns.push(fill(shape, first, other, later).replaceAll(FIRST_IN_PARENTHESES, '$1'));
        // A first step and the predicates on it are one, so each is given its meaning with them.
        const meaning = shape.replaceAll(/(FIRST|OTHER)((?:\[[^\]]*\])*)/gv, (_, name: string, predicates: string) =>
          expressionOf(name === 'FIRST' ? first : other, predicates)
        );
        const expression = fill(meaning, '', '', later);
        expressions.push(expression.replaceAll(FIRST_IN_PARENTHESES, (_, step: string) => expressionOf(step, '')));
      }
    }
  }
  return { patterns, expressions };
}

/** Checks each pattern against what its expression selects. */
function expectAgreement(patterns: readonly string[], nodes: string, expressions: readonly string[]): void {
  const matched = matchedByEach(patterns, nodes);
  const selected = selectedByEach(expressions);
  const show = (labels: readonly string[]): string[] =>
    patterns.map((pattern, index) => `${pattern}: ${labels[index]}`);
  expect(show(matched)).toEqual(show(selected));
}

// A pattern matches a node that its expression selects from some node of the tree (XSLT §5.5), so each is checked against that, evaluated as XPath.
describe('in a document, a pattern matches what its expression selects from any node', () => {
  /** A first step as it stands; a document test with no axis is on the self axis. */
  const expressionInDocument = (step: string, predicates: string): string =>
    (step === 'document-node()' ? 'self::document-node()' : step) + predicates;

  it.each([...STEP_SHAPES, ...PATH_SHAPES, ...OPERATOR_SHAPES, ...POSITIONED_SHAPES])('%s', (shape) => {
    const { patterns, expressions } = patternsOf(
      shape,
      [...STARTS, ...STEPS],
      [...STARTS, ...OTHER_STEPS],
      expressionInDocument
    );
    expectAgreement(
      patterns,
      NODES_OF_DOCUMENT,
      expressions.map((expression) => `(${NODES_OF_DOCUMENT})/(${expression})`)
    );
  });
});

describe('with no document above, a pattern matches what its expression selects from any node, a first child step giving the root too', () => {
  /** What a first child, attribute or namespace step selects of a root that is no document: that root. */
  const AT_ROOT: Readonly<Record<string, string>> = {
    'node()': '(self::element() | self::text() | self::comment() | self::processing-instruction())',
    '@lang': 'self::attribute(lang)',
    '@*': 'self::attribute()',
    '@node()': 'self::attribute()',
    'namespace::p': `self::namespace-node()[name() = 'p']`,
  };

  /** A first step, or the root it stands for: no node a step selects is one it selects at the root. */
  const expressionInFragment = (step: string, predicates: string): string => {
    if (step === 'document-node()') return `self::document-node()${predicates}`;
    if (step.includes('self::') || step.startsWith('descendant') || step === 'child::document-node()')
      return step + predicates;
    const atRoot = AT_ROOT[step] ?? `self::${step}`;
    return `(${step}${predicates} | ${atRoot}[empty(..)]${predicates})`;
  };

  it.each([...STEP_SHAPES, ...PATH_SHAPES, ...OPERATOR_SHAPES])('%s', (shape) => {
    const { patterns, expressions } = patternsOf(shape, STEPS, OTHER_STEPS, expressionInFragment);
    expectAgreement(
      patterns,
      NODES_OF_FRAGMENTS,
      expressions.map((expression) => `$fragments ! ((${NODES_OF_TREE})/(${expression}))`)
    );
  });
});
