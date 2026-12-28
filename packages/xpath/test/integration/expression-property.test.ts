import { test } from '@fast-check/vitest';
import { describe, expect } from 'vitest';
import { inOrder, labelsIn, ROOT } from './ordered-trees.ts';
import { nodeExpression } from './random-expressions.ts';
import { REGIMES } from './regimes.ts';

// A longer run sets the scale.
const SCALE = Number(globalThis.process?.env['EXEMPLAR_FUZZ_SCALE'] ?? 1);
const RUNS = { numRuns: 2000 * SCALE };

describe.each(REGIMES)('any expression of nodes, $name', (regime) => {
  test.prop([nodeExpression], RUNS)(
    'gives the same nodes whatever the compiler knows of its parts',
    async ({ plain, hidden }) => {
      expect(await labelsIn(regime, plain, ROOT)).toEqual(await labelsIn(regime, hidden, ROOT));
    }
  );

  test.prop([nodeExpression, nodeExpression], RUNS)(
    'gives a path the nodes of its last step in document order, each once (XPath §3.3.1.1)',
    async (from, step) => {
      const joined = await labelsIn(regime, `(${from.plain}) ! (${step.plain})`, ROOT);
      expect(await labelsIn(regime, `(${from.plain})/(${step.plain})`, ROOT)).toEqual(inOrder(joined));
    }
  );
});
