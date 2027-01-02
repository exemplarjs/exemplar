import { eventsAsync, factory, failure, type Files, MAIN, read, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import type { InputOptions } from '@exemplarjs/xml';

const WITHOUT_FIXUPS = { settings: { fixupBaseURIs: false } };

describe.each<[string, (answer: () => Promise<never>) => InputOptions]>([
  ['an entityResolver', (answer) => ({ entityResolver: { resolveEntity: answer } })],
  ['a uriResolver', (answer) => ({ uriResolver: { resolve: answer } })],
])('%s that fails (XInclude §4.4)', (_which, optionsWith) => {
  const throwing = {
    options: optionsWith(() => {
      throw new Error('disk');
    }),
  };
  const rejecting = { options: optionsWith(() => Promise.reject(new Error('disk'))) };
  const readAsync = (text: string, setup: typeof throwing): Promise<string> =>
    eventsAsync(factory({}, setup).createAsyncStreamReader({ text, systemId: MAIN }));

  it('leads to the fallback, whether it throws or its promise is rejected', async () => {
    for (const parse of ['', 'parse="text" ']) {
      const text = `<r ${XI}><xi:include ${parse}href="part.xml"><xi:fallback>F</xi:fallback></xi:include></r>`;
      expect(read({}, text, throwing)).toBe(`<r ${XI}>F</r>`);
      for (const setup of [throwing, rejecting]) expect(await readAsync(text, setup)).toBe(`<r ${XI}>F</r>`);
    }
  });

  it('gives an error that says why, with no fallback', async () => {
    const text = `<r ${XI}><xi:include href="part.xml"/></r>`;
    const expected = expect.objectContaining({
      code: 'XINCLUDE_RESOURCE',
      description: 'Reading file:///doc/part.xml failed: Error: disk',
    });
    expect(() => read({}, text, throwing)).toThrow(expected);
    for (const setup of [throwing, rejecting]) await expect(readAsync(text, setup)).rejects.toThrow(expected);
  });
});

describe('a fallback in place of the document element (XInclude §4.5)', () => {
  const FILES: Files = { 'file:///doc/plain.xml': '<plain/>', 'file:///doc/note.txt': 'note' };

  /** A document whose element is an xi:include that gives the fallback's content. */
  const inFallback = (content: string): string =>
    `<xi:include ${XI} href="missing.xml"><xi:fallback>${content}</xi:fallback></xi:include>`;

  it.each([
    ['of an inclusion', '<!--c--><xi:include href="plain.xml"/>', '<!--c--><plain></plain>'],
    [
      'of another fallback',
      '<xi:include href="none.xml"><xi:fallback><f/></xi:fallback></xi:include>',
      `<f ${XI}></f>`,
    ],
    ['beside an empty fallback', '<xi:include href="none.xml"><xi:fallback/></xi:include><f/>', `<f ${XI}></f>`],
  ])('gives the one element %s', (_what, content, result) => {
    expect(read(FILES, inFallback(content), WITHOUT_FIXUPS)).toBe(result);
  });

  it.each([
    ['two elements, the first one included', '<xi:include href="plain.xml"/><f/>'],
    ['two elements, the last one included', '<f/><xi:include href="plain.xml"/>'],
    ['included text', '<xi:include href="note.txt" parse="text"/><f/>'],
    ['no element', '<xi:include href="none.xml"><xi:fallback/></xi:include>'],
  ])('is rejected when it gives %s', (_what, content) => {
    expect(failure(FILES, inFallback(content))).toBe('XINCLUDE_ROOT');
  });
});

describe('a reference into the document that selects an xi:include (XInclude §4.2)', () => {
  it.each([
    ['text it includes', '<xi:include href="note.txt" parse="text"/>', 'Note'],
    [
      'its fallback’s text around an element',
      '<xi:include href="none.xml"><xi:fallback>a <i>b</i> c</xi:fallback></xi:include>',
      'a <i>b</i> c',
    ],
  ])('gives %s', (_what, include, content) => {
    const main = `<r ${XI}><a>${include}</a><xi:include xpointer="element(/1/1/1)"/></r>`;
    expect(read({ 'file:///doc/note.txt': 'Note' }, main, WITHOUT_FIXUPS)).toBe(
      `<r ${XI}><a>${content}</a>${content}</r>`
    );
  });
});
