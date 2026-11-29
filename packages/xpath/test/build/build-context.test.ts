import { describe, expect, it } from 'vitest';
import { NODES, ONE_INTEGER } from '@/types/static-type';
import { buildContextFor } from '../helpers/build.ts';
import { expectOutcomes } from '../helpers/outcomes.ts';

describe('a build context', () => {
  it('gives each binding the next slot, and finds the nearest binding of a key', () => {
    const context = buildContextFor('');
    expect(context.bind('Q{}a', NODES)).toBe(0);
    expect(context.bind('Q{}a', ONE_INTEGER)).toBe(1);
    expect(context.findVariable('Q{}a')).toMatchObject({ slot: 1, type: ONE_INTEGER });
    context.unbind();
    expect(context.findVariable('Q{}a')).toMatchObject({ slot: 0, type: NODES });
    context.unbind();
    context.unbind();
    expect(context.findVariable('Q{}a')).toBeUndefined();
    expect(context.slotCount).toBe(2);
  });

  it('gives a declared variable the type it is declared with', () => {
    const variables = { b: 'text', c: [1, 2] };
    expectOutcomes(
      [
        ['string-length($b)', 'xs:integer 4'],
        ['count($c)', 'xs:integer 2'],
      ],
      { variables }
    );
    expectOutcomes(
      [
        ['string-length($b)', 'xs:integer 4'],
        ['count($c)', 'xs:integer 2'],
      ],
      { variables, types: { b: 'xs:string', c: 'xs:integer*' } }
    );
  });

  it('builds with another type of focus and puts the one before back', () => {
    const context = buildContextFor('');
    expect(context.withFocusType(NODES, () => context.focusType)).toBe(NODES);
    expect(context.focusType).toBeUndefined();
  });

  it('builds a repeated part with a region of its own, and gives the slots of what was cached in it', () => {
    const context = buildContextFor('');
    const none = context.buildRepeated(0, () => context.region?.depth);
    expect(none).toEqual({ built: 0, slots: undefined });
    const some = context.buildRepeated(1, () => {
      context.region?.slots.push(7);
      return context.region?.depth;
    });
    expect(some).toEqual({ built: 1, slots: [7] });
    expect(context.region).toBeUndefined();
    expect(context.depth).toBe(0);
  });
});
