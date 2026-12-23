import { test } from '@test/helpers/fixtures';
import { COUNTING_ACCUMULATOR } from '@test/helpers/transform';
import { describe, expect } from 'vitest';

/** A source with a namespace, an attribute and nested elements. */
const SOURCE = '<doc xmlns:p="urn:p"><a k="1"><b/><c/></a></doc>';

/** An accumulator that counts elements, applied to the source. */
const ACCUMULATOR = `<xsl:mode use-accumulators="n"/>${COUNTING_ACCUMULATOR}`;

/** A template for the document that writes what the expression gives, as text. */
const valueOfStylesheet = (select: string) =>
  `<xsl:output method="text"/>${ACCUMULATOR}<xsl:template match="/">
    <xsl:variable name="e" as="element()"><e/></xsl:variable><xsl:value-of select="${select}"/></xsl:template>`;

/** A row: what it shows, an expression, and what it gives. */
type Row = [name: string, select: string, expected: string];

describe('copy-of() (XSLT §18.3)', () => {
  test.for<Row>([
    [
      'copies the nodes it is given deeply, with no parent',
      'let $copy := copy-of(w:wait(doc/a)) return (count($copy/*), empty($copy/..), $copy is doc/a)',
      '2 true false',
    ],
    ['copies the context item when it is given no argument', 'doc/a/copy-of()/@k', '1'],
    ['gives other items as they are', `copy-of((1, 'x'))`, '1 x'],
    ['keeps the accumulator values of what it copies', `copy-of(doc/a)/c/accumulator-before('n')`, '4'],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select), SOURCE)).toBe(expected);
  });
});

describe('snapshot() (XSLT §18.4)', () => {
  test.for<Row>([
    [
      'copies a node deeply, inside copies of its ancestors that have their attributes but no other children',
      'let $copy := snapshot(w:wait(doc/a/b)) return (name($copy/..), $copy/../@k, count($copy/../*), $copy/../.. instance of element(doc), $copy/root() instance of document-node())',
      'a 1 1 true true',
    ],
    [
      'copies an attribute in a copy of its element that has no children',
      'let $copy := snapshot(doc/a/@k) return (string($copy), name($copy/..), count($copy/../node()))',
      '1 a 0',
    ],
    [
      'copies a namespace node in a copy of its element',
      'let $copy := snapshot(doc/namespace::p) return (string($copy), name($copy/..))',
      'urn:p doc',
    ],
    ['copies a document whole', 'count(snapshot(/)//*)', '4'],
    [
      'copies a node with no parent as copy-of does',
      'let $copy := snapshot($e) return (name($copy), empty($copy/..))',
      'e true',
    ],
    ['copies the context item when it is given no argument', 'doc/a/b/snapshot()/../@k', '1'],
    ['gives other items as they are', 'snapshot(1)', '1'],
    [
      'keeps the accumulator values of the node and of its ancestors',
      `snapshot(doc/a/c)/accumulator-before('n'), snapshot(doc/a/c)/../accumulator-before('n')`,
      '4 2',
    ],
  ])('%s', async ([_, select, expected], { run }) => {
    expect(await run(valueOfStylesheet(select), SOURCE)).toBe(expected);
  });
});
