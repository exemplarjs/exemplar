import { describe, it } from 'vitest';
import {
  expectAgreementInDocument,
  expectAgreementInFragments,
  OPERATOR_SHAPES,
  POSITIONED_SHAPES,
  STEP_SHAPES,
} from './combinations.ts';

// Paths take the longest, so they have files of their own that run at the same time as this one.
describe('in a document, a pattern matches what its expression selects from any node', () => {
  it.each([...STEP_SHAPES, ...OPERATOR_SHAPES, ...POSITIONED_SHAPES])('%s', (shape) =>
    expectAgreementInDocument(shape)
  );
});

describe('with no document above, a pattern matches what its expression selects from any node, a first child step giving the root too', () => {
  it.each([...STEP_SHAPES, ...OPERATOR_SHAPES])('%s', (shape) => expectAgreementInFragments(shape));
});
