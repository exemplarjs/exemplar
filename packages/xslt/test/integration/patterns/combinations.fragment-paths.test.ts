import { describe, it } from 'vitest';
import { expectAgreementInFragments, PATH_SHAPES } from './combinations.ts';

describe('with no document above, a pattern matches what its expression selects from any node, a first child step giving the root too', () => {
  it.each(PATH_SHAPES)('%s', (shape) => expectAgreementInFragments(shape));
});
