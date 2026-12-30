import { fc, test } from '@fast-check/vitest';
import { toTextChunks, tokens } from '@test/helpers/lexical';
import { describe, expect, it } from 'vitest';
import { TokenEndDetector } from '@/tokenizer/token-end';

/** Whether the detector says, after each piece of a token, that it may have ended. */
function detectedEnds([first = '', ...rest]: string[]): boolean[] {
  const detector = new TokenEndDetector(first);
  const ends = [detector.mayHaveEnded()];
  for (const piece of rest) {
    detector.append(piece);
    ends.push(detector.mayHaveEnded());
  }
  return ends;
}

/** What the property test joins into tokens: delimiters, whole and in part, and what may stand between them. */
const FRAGMENTS = [
  ' ',
  '<!DOCTYPE a [',
  ...`< </ <! <!-- -- <? ?> <![CDATA[ ]]> <!ENTITY %p; ] > " ' & &amp; &#65; ; a a=" = - /`.split(' '),
];

describe('TokenEndDetector', () => {
  it.each([
    ['a start tag', '<a b=">" c=\'">\' d="/"', '>'],
    ['an end tag', '</a ', '>'],
    ['an end tag with a quote in it', '</a"', '>'],
    ['a comment', '<!-- > -> <a> - ', '-->'],
    ['a CDATA section', '<![CDATA[ > ]> ]] ]', ']>'],
    ['a PI', '<?p > ? "', '?>'],
    ['a DOCTYPE without a subset', '<!DOCTYPE a PUBLIC "p" \'[>"\' ', '>'],
    ['a DOCTYPE', '<!DOCTYPE a [<!ENTITY a "]>"> %p; <!--]>\'--> <?p ]>"?> <!ATTLIST a b CDATA \'>\'>] ', '>'],
    ['a DOCTYPE with a [ in a declaration', '<!DOCTYPE a [<!x ["]>]>', '">]>'],
    ['a DOCTYPE with a declaration that starts with a hyphen', '<!DOCTYPE a [<!-"]>', '">]>'],
    ['text before markup', 'a > ; ]] " &amp;&lt;&gt; &apos;&quot; &#65;&#x41;', '<'],
    ['text before the reference to an entity', 'a &amp; &chapter', ';'],
    ['text before a name like a predefined one', 'a &am', ';'],
    ['text before a name that starts with a predefined one', 'a &ampere', ';'],
    ['text before a reference that whitespace breaks', 'a &b', ' '],
    ['text before a reference that markup breaks', 'AT&T', '<'],
    ['text before a reference that another breaks', 'a &b', '&'],
  ])('finds the end of %s where the tokenizer does, in pieces of any size', (_kind, unfinished, end) => {
    for (let size = 1; size <= unfinished.length; size++) {
      const pieces = [...toTextChunks(unfinished, size), end];
      const ends = pieces.map((_, i) => i === pieces.length - 1);
      expect(detectedEnds(pieces)).toEqual(ends);
      // The source has nothing more for now after each piece.
      const scanned = tokens(pieces.flatMap((piece) => [piece, null]));
      expect(scanned.slice(0, pieces.length).map((token) => token !== 'need input')).toEqual(ends);
    }
  });

  test.prop([fc.array(fc.constantFrom(...FRAGMENTS), { minLength: 1, maxLength: 10 })], { numRuns: 2000 })(
    'finds the end of any token no later than the tokenizer',
    (fragments) => {
      const text = fragments.join('');
      const detector = new TokenEndDetector(text.charAt(0));
      for (let length = 1; length <= text.length; length++) {
        const [first = ''] = tokens([text.slice(0, length), null]);
        // An error in the token may be found later.
        if (detector.mayHaveEnded() || / @\d+$/.test(first)) return;
        expect(first).toBe('need input');
        detector.append(text.charAt(length));
      }
    }
  );
});
