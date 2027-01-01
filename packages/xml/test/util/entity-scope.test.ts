import { describe, expect, it } from 'vitest';
import { ExternalEntity } from '@/entities/entity-stack';
import { EntityScope } from '@/util/entity-scope';

/** Two entities read from one URI, as a resolver may give them, and one from another. */
const [x, sameAsX, y] = ['urn:x', 'urn:x', 'urn:y'].map((uri) => new ExternalEntity(uri)) as [
  ExternalEntity,
  ExternalEntity,
  ExternalEntity,
];

describe('EntityScope', () => {
  it('gives a node in another external entity than its parent that entity’s URI as its base (XML Base §4.2)', () => {
    const scope = new EntityScope<string>(undefined);
    expect(scope.enter('a', undefined)).toBeUndefined();
    expect([scope.entityBaseIn(undefined), scope.entityBaseIn(x)]).toEqual([undefined, 'urn:x']);
    expect(scope.enter('b', x)).toBe('urn:x');
    expect([scope.entityBaseIn(x), scope.entityBaseIn(y)]).toEqual([undefined, 'urn:y']);
  });

  it('tells apart two entities that were read from one URI', () => {
    const scope = new EntityScope<string>(x);
    expect([scope.entityBaseIn(x), scope.entityBaseIn(sameAsX), scope.enter('a', sameAsX)]).toEqual([
      undefined,
      'urn:x',
      'urn:x',
    ]);
  });

  it('goes back to the parent’s entity when an element is left', () => {
    const scope = new EntityScope<string>(x);
    scope.enter('a', x);
    scope.enter('b', y);
    scope.enter('c', y);
    expect(scope.leave('c')).toBe(false);
    expect(scope.entityBaseIn(y)).toBeUndefined();
    expect(scope.leave('b')).toBe(true);
    expect([scope.entityBaseIn(x), scope.entityBaseIn(y)]).toEqual([undefined, 'urn:y']);
    scope.leave('a');
    expect(scope.entityBaseIn(x)).toBeUndefined();
  });

  it('gives no base to a node in the document’s own text', () => {
    const scope = new EntityScope<string>(x);
    expect(scope.entityBaseIn(undefined)).toBeUndefined();
  });
});
