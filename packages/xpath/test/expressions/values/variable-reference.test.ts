import { describe, it } from 'vitest';
import { expectOutcomes } from '../../helpers/outcomes.ts';

describe('a variable reference', () => {
  it('reads a declared variable, and the nearest binding of a name', () => {
    const variables = { a: [1, 2, 3], b: 'text' };
    expectOutcomes(
      [
        ['$a', 'xs:integer 1, xs:integer 2, xs:integer 3'],
        ['$b', 'xs:string text'],
        ['count($a)', 'xs:integer 3'],
        ['$a[2]', 'xs:integer 2'],
        ['for $a in (7, 8) return $a', 'xs:integer 7, xs:integer 8'],
        [
          'for $c in $a return ($c, $b)',
          'xs:integer 1, xs:string text, xs:integer 2, xs:string text, xs:integer 3, xs:string text',
        ],
      ],
      { variables }
    );
  });

  it('raises XPST0008 for a variable that is not declared', () => {
    expectOutcomes([
      ['$none', 'error XPST0008'],
      ['for $a in 1 return $b', 'error XPST0008'],
    ]);
  });
});
