import { expect, it } from 'vitest';
import { ExternalEntity } from '@/entities/entity-stack';

it('orders external entities by when they were entered', () => {
  const first = new ExternalEntity('urn:x');
  const second = new ExternalEntity('urn:x');
  expect([second.isAfter(first), first.isAfter(second), first.isAfter(first)]).toEqual([true, false, false]);
});
