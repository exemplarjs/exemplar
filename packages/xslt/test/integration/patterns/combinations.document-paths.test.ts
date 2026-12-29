import { describe, it } from 'vitest';
import { expectAgreementInDocument, PATH_SHAPES } from './combinations.ts';

describe('in a document, a pattern matches what its expression selects from any node', () => {
  it.each(PATH_SHAPES)('%s', (shape) => expectAgreementInDocument(shape));
});
