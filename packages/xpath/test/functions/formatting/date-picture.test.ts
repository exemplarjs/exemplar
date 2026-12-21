import { describe, expect, it } from 'vitest';
import { parseDatePicture } from '@/functions/formatting/date-picture';
import { codeOf } from '../../helpers/evaluate.ts';

/** The code a picture raises, or undefined. */
const failure = (picture: string): string | undefined => codeOf(() => parseDatePicture(picture));

describe('format-date pictures', () => {
  it('split literal text from markers, reading doubled brackets as literals', () => {
    expect(parseDatePicture('[[[D]]] of [MNn]')).toEqual([
      '[',
      {
        component: 'D',
        presentation: undefined,
        ordinal: false,
        alphabetic: false,
        traditional: false,
        width: undefined,
      },
      '] of ',
      { component: 'M', presentation: 'Nn', ordinal: false, alphabetic: false, traditional: false, width: undefined },
    ]);
  });

  it('read second modifiers and widths after the last comma, ignoring whitespace', () => {
    expect(parseDatePicture('[D1o][Y9,999,*][ f 0 0 ,2-4][Z0t][D1o(-e)t]')).toEqual([
      { component: 'D', presentation: '1', ordinal: true, alphabetic: false, traditional: false, width: undefined },
      {
        component: 'Y',
        presentation: '9,999',
        ordinal: false,
        alphabetic: false,
        traditional: false,
        width: { minimum: undefined, maximum: undefined },
      },
      {
        component: 'f',
        presentation: '00',
        ordinal: false,
        alphabetic: false,
        traditional: false,
        width: { minimum: 2, maximum: 4 },
      },
      { component: 'Z', presentation: '0', ordinal: false, alphabetic: false, traditional: true, width: undefined },
      { component: 'D', presentation: '1', ordinal: true, alphabetic: false, traditional: true, width: undefined },
    ]);
  });

  it('read a as the second modifier that asks for alphabetic numbering', () => {
    expect(parseDatePicture('[Dia][MIoa]')).toEqual([
      { component: 'D', presentation: 'i', ordinal: false, alphabetic: true, traditional: false, width: undefined },
      { component: 'M', presentation: 'I', ordinal: true, alphabetic: true, traditional: false, width: undefined },
    ]);
  });

  it('keep literal text after the last marker', () => {
    expect(parseDatePicture('Day [D].').at(-1)).toBe('.');
  });

  it('reject unknown components, bad widths and unbalanced brackets', () => {
    const pictures = ['[bla]', '[]', '[Y', 'Y]', '[f1,0-3]', '[f1,*-0]', '[f1,3-2]', '[M,x]'];
    expect(pictures.map((picture) => failure(picture))).toEqual(pictures.map(() => 'FOFD1340'));
  });
});
