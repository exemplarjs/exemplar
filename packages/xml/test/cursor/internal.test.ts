import { describe, expect, it } from 'vitest';
import {
  ADD_FILTER,
  ANCESTOR_XML_ATTRIBUTES,
  ATTRIBUTE_DEFAULT,
  CREATE_READER,
  DOCUMENT_LENGTH,
  DTD_COMPLETE,
  DTD_ITEMS,
  ELEMENT_DEPTH,
  ELEMENT_SERIAL,
  ERROR_REPORTER,
  EVENT_OFFSET,
  EVENT_POSITION,
  HAS_FILTERS,
  INCLUDED_DECLARATIONS,
  isIndex,
  SET_ENTITY_LISTENER,
  NAMESPACES_IN_SCOPE,
  outOfRange,
  READ_EVENT,
  READER_OPTIONS,
} from '@/cursor/internal';

describe('indexes', () => {
  it('takes an integer from 0 that fits in 32 bits as an index', () => {
    expect([0, 1, 2 ** 32 - 1].map((n) => isIndex(n))).toEqual([true, true, true]);
    expect([-1, 0.5, 2 ** 32, Number.NaN].map((n) => isIndex(n))).toEqual([false, false, false, false]);
  });

  it('throws a RangeError naming what the index is out of range for', () => {
    expect(() => outOfRange('Attribute', 3)).toThrow(
      new RangeError('Attribute index 3 is out of range for the current event')
    );
  });
});

describe('the cursor hooks', () => {
  it('are distinct symbols', () => {
    const hooks = [
      ADD_FILTER,
      ANCESTOR_XML_ATTRIBUTES,
      ATTRIBUTE_DEFAULT,
      CREATE_READER,
      DOCUMENT_LENGTH,
      DTD_COMPLETE,
      DTD_ITEMS,
      ELEMENT_DEPTH,
      ELEMENT_SERIAL,
      ERROR_REPORTER,
      EVENT_OFFSET,
      EVENT_POSITION,
      HAS_FILTERS,
      INCLUDED_DECLARATIONS,
      SET_ENTITY_LISTENER,
      NAMESPACES_IN_SCOPE,
      READ_EVENT,
      READER_OPTIONS,
    ];
    for (const hook of hooks) expect(typeof hook).toBe('symbol');
    expect(new Set(hooks).size).toBe(hooks.length);
  });
});
