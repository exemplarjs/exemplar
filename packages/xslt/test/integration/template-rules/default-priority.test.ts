import {
  END_OF_LINE,
  linesOf,
  matchedByEach,
  NODES_OF_DOCUMENT,
  NODES_OF_FRAGMENTS,
  selectedByEach,
} from '@test/helpers/patterns';
import { beforeAll, describe, expect, it } from 'vitest';

type Row = readonly [pattern: string, priority: number];

/** Node tests of elements, each with the priority of a pattern that is that test alone (XSLT §6.5). */
const ELEMENT_TESTS: readonly Row[] = [
  ['node()', -0.5],
  ['*', -0.5],
  ['element()', -0.5],
  ['element(*)', -0.5],
  ['p:*', -0.25],
  ['Q{urn:p}*', -0.25],
  ['*:para', -0.25],
  ['para', 0],
  ['p:note', 0],
  ['Q{}para', 0],
  ['Q{urn:p}note', 0],
  ['element(para)', 0],
  ['element(Q{urn:p}note)', 0],
  ['element(*, xs:untyped)', 0],
  ['element(*, xs:untyped?)', 0],
  ['element(*, xs:anyType)', 0],
  ['element(para, xs:untyped)', 0.25],
  ['element(para, xs:untyped?)', 0.25],
  ['element(para, xs:anyType)', 0.25],
];

/** Node tests of attributes. */
const ATTRIBUTE_TESTS: readonly Row[] = [
  ['node()', -0.5],
  ['*', -0.5],
  ['attribute()', -0.5],
  ['attribute(*)', -0.5],
  ['p:*', -0.25],
  ['Q{urn:p}*', -0.25],
  ['*:lang', -0.25],
  ['lang', 0],
  ['p:kind', 0],
  ['Q{urn:p}kind', 0],
  ['attribute(lang)', 0],
  ['attribute(*, xs:untypedAtomic)', 0],
  ['attribute(*, xs:anyAtomicType)', 0],
  ['attribute(lang, xs:untypedAtomic)', 0.25],
  ['attribute(lang, xs:anyAtomicType)', 0.25],
];

/** Node tests of text, comments and processing instructions. */
const OTHER_CHILD_TESTS: readonly Row[] = [
  ['text()', -0.5],
  ['comment()', -0.5],
  ['processing-instruction()', -0.5],
  ['processing-instruction(pi)', 0],
  [`processing-instruction('pi')`, 0],
];

/** Node tests of namespace nodes. */
const NAMESPACE_TESTS: readonly Row[] = [
  ['node()', -0.5],
  ['*', -0.5],
  ['namespace-node()', -0.5],
  ['p', 0],
];

/** Patterns of documents, which are of one node test. A test of the document's element gives its own priority. */
const DOCUMENT_PATTERNS: readonly Row[] = [
  ['document-node()', -0.5],
  ['document-node(element())', -0.5],
  ['document-node(element(*))', -0.5],
  ['document-node(element(doc))', 0],
  ['document-node(element(*, xs:untyped))', 0],
  ['document-node(element(doc, xs:untyped))', 0.25],
  ['document-node(element(doc, xs:untyped?))', 0.25],
];

/** Each test on each axis a pattern's step may have; the axis makes no difference to the priority. */
function onAxes(tests: readonly Row[], axes: readonly string[]): Row[] {
  return axes.flatMap((axis) => tests.map(([test, priority]): Row => [axis + test, priority]));
}

const CHILD_AXES = ['', 'child::', 'descendant::', 'descendant-or-self::', 'self::'];

/** Patterns of one step with no predicate. */
const STEPS: readonly Row[] = [
  ...onAxes([...ELEMENT_TESTS, ...OTHER_CHILD_TESTS], CHILD_AXES),
  ...onAxes(ATTRIBUTE_TESTS, ['@', 'attribute::']),
  ...onAxes(
    ATTRIBUTE_TESTS.filter(([test]) => test.startsWith('attribute(')),
    ['']
  ),
  ...onAxes(NAMESPACE_TESTS, ['namespace::']),
  ['namespace-node()', -0.5],
  ...DOCUMENT_PATTERNS,
];

/** Patterns whose priority is not that of a step. */
const OTHER_PATTERNS: readonly Row[] = [
  ['/', -0.5],
  ['.', -1],
  ['.[true()]', 1],
  ['.[self::para]', 1],
  ['.[. instance of attribute()]', 1],
  ['.[self::*][@lang]', 1],
  ['/doc', 0.5],
  ['//para', 0.5],
  ['sec/para', 0.5],
  ['sec//para', 0.5],
  ['sec/@lang', 0.5],
  ['*/node()', 0.5],
  ['sec/(para | sec)', 0.5],
  ['(sec | doc)/para', 0.5],
  ['sec/(* except sec)', 0.5],
  ['(para)[1]', 0.5],
  ['(para | sec)[1]', 0.5],
  ['(* except sec)[1]', 0.5],
  [`id('s1')`, 0.5],
  [`id('s1')/para`, 0.5],
  [`key('by-lang', 'de')`, 0.5],
  ['$paras', 0.5],
  ['$paras/@lang', 0.5],
  ['$paras[1]', 0.5],
  ['root()', 0.5],
  ['root()/doc', 0.5],
];

/** The steps whose nodes can be below another: all but documents. */
const STEPS_BELOW_DOCUMENT = STEPS.filter(([step]) => !step.startsWith('document-node('));

/** Patterns made of one that is a step, each with the priority that gives it. */
const DERIVED_PATTERNS: readonly Row[] = [
  // Parentheses are stripped.
  ...STEPS.map(([step, priority]): Row => [`(${step})`, priority]),
  ...STEPS.map(([step, priority]): Row => [`((${step}))`, priority]),
  // The first operand of except and intersect decides.
  ...STEPS.map(([step, priority]): Row => [`${step} except nothing`, priority]),
  ...STEPS.map(([step, priority]): Row => [`(${step} except nothing)`, priority]),
  ...STEPS.map(([step, priority]): Row => [`${step} intersect ${step}`, priority]),
  ...STEPS.map(([step, priority]): Row => [`${step} except nothing except para/para`, priority]),
  ...STEPS.map(([step, priority]): Row => [`${step} intersect ${step} except para/para`, priority]),
  // A predicate, a path or what is selected by one is every other case.
  ...STEPS.map(([step]): Row => [`${step}[true()]`, 0.5]),
  ...STEPS.map(([step]): Row => [`(${step})[true()]`, 0.5]),
  ...STEPS.map(([step]): Row => [`${step}[true()] except nothing`, 0.5]),
  ...STEPS_BELOW_DOCUMENT.map(([step]): Row => [`//${step}`, 0.5]),
  ...STEPS_BELOW_DOCUMENT.map(([step]): Row => [`//${step} except nothing`, 0.5]),
];

/** The first operand of `except` and `intersect` decides, whatever the second is. */
const SET_OPERATIONS: readonly Row[] = [
  ['* except para', -0.5],
  ['* intersect sec', -0.5],
  ['* except sec/para', -0.5],
  ['* except (para | sec)', -0.5],
  ['* except $paras', -0.5],
  ['@* except @lang', -0.5],
  ['p:* except p:other', -0.25],
  ['para except para[1]', 0],
  ['para intersect *', 0],
  ['para intersect element(*, xs:untyped)', 0],
  ['element(para, xs:untyped) except sec', 0.25],
  ['sec/para except sec', 0.5],
  ['para[@lang] intersect *', 0.5],
  ['$paras except sec', 0.5],
  ['$paras intersect para', 0.5],
  [`key('by-lang', 'de') intersect para`, 0.5],
  ['(sec | para) except sec', 0.5],
];

const ALL_NODES = `${NODES_OF_DOCUMENT}, ${NODES_OF_FRAGMENTS}`;

/** A template rule that writes its name, then the content given, for each node it is chosen for. */
function rule(match: string, name: string | number, attributes = '', content = '', mode = 'm'): string {
  return `<xsl:template match="${match}" mode="${mode}" xmlns:p="urn:p" ${attributes}>${name} ${content}</xsl:template>`;
}

/**
 * The patterns of some rows whose default priority is not the one given: for each, one stylesheet sets a rule for it
 * beside one for every node with that priority, written before it in one mode and after it in another.
 */
function wrongPriorities(rows: readonly Row[]): Row[] {
  const rules = rows.flatMap(([pattern, priority], index) => {
    const rival = (mode: string): string => rule('.[true()]', 'rival', `priority="${priority}"`, '', mode);
    return [rival(`before${index}`), rule(pattern, 'own', '', '', `before${index}`)].concat(
      rule(pattern, 'own', '', '', `after${index}`),
      rival(`after${index}`)
    );
  });
  const lines = rows.map(
    (_, index) =>
      `<xsl:apply-templates select="${ALL_NODES}" mode="before${index}"/>|<xsl:apply-templates select="${ALL_NODES}" mode="after${index}"/>${END_OF_LINE}`
  );
  const results = linesOf(rules.join(''), lines.join(''));
  // Of two rules of one priority the last written is chosen.
  return rows.filter((_, index) => {
    const [before = '', after = ''] = (results[index] ?? '').split('|');
    return !before.includes('own') || after.includes('own');
  });
}

describe('the default priority (XSLT §6.5)', () => {
  it.each([
    ['a step', STEPS],
    ['a pattern made of a step', DERIVED_PATTERNS],
    ['except and intersect', SET_OPERATIONS],
    ['any other pattern', OTHER_PATTERNS],
  ])('of %s', (_, rows) => {
    expect(wrongPriorities(rows)).toEqual([]);
  });

  it('is that of each alternative of a union, as if each were a rule', () => {
    const rulesFor = (match: string): string =>
      rule(match, 'own') +
      rule('.[true()]', 'rival', 'priority="-0.3"') +
      rule('.[. instance of node()]', 'rest', 'priority="-2"');
    for (const match of [
      'para | * | sec[1]',
      'para union * union sec[1]',
      '(para | *) | sec[1]',
      '(para | (* | sec[1]))',
    ])
      expect(
        linesOf(rulesFor(match), '<xsl:apply-templates select="/doc | /doc/sec | /doc/sec/para[1]" mode="m"/>')[0]
      ).toBe('rival own own');
  });
});

describe('where rules of every default priority match a node', () => {
  const rows = [...STEPS.filter(([step]) => !step.includes('::')), ...OTHER_PATTERNS, ...SET_OPERATIONS];
  /** The rows with the labels each matches, and the labels of every node, found before the tests run. */
  let matchedRows: { pattern: string; priority: number; index: number; labels: string[] }[] = [];
  let labels: string[] = [];

  beforeAll(() => {
    const matches = matchedByEach(
      rows.map(([pattern]) => pattern),
      NODES_OF_DOCUMENT
    ).map((line) => line.split(' '));
    labels = selectedByEach([NODES_OF_DOCUMENT])[0]?.split(' ') as string[];
    matchedRows = rows.map(([pattern, priority], index) => ({
      pattern,
      priority,
      index,
      labels: matches[index] as string[],
    }));
  });

  it.each([
    ['as written', false],
    ['the other way round', true],
  ])('xsl:next-match goes through them by priority, then from the last written: %s', (_, isReversed) => {
    const written = isReversed ? matchedRows.toReversed() : matchedRows;
    const rules = written.map(({ pattern, index }) => rule(pattern, index, '', '<xsl:next-match/>'));
    const body = `<xsl:for-each select="${NODES_OF_DOCUMENT}"><xsl:apply-templates select="." mode="m"/>${END_OF_LINE}</xsl:for-each>`;
    const visitedPatterns = linesOf(rules.join(''), body)
      .slice(0, labels.length)
      .map((line) => line.split(' ').filter((each) => each !== ''))
      .map((indexes) => indexes.map((index) => rows[Number(index)]?.[0]));
    const expected = labels.map((label) =>
      written
        .map((each, order) => ({ ...each, order }))
        .filter((each) => each.labels.includes(label))
        .toSorted((first, second) => second.priority - first.priority || second.order - first.order)
        .map(({ pattern }) => pattern)
    );
    expect(visitedPatterns).toEqual(expected);
  });
});
