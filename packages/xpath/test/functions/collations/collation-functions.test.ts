import { describe, expect, it } from 'vitest';
import { XPathCompiler } from '@/index';
import { evaluate, strings } from '../../helpers/evaluate.ts';

const HTML = '"http://www.w3.org/2005/xpath-functions/collation/html-ascii-case-insensitive"';
const UCA = '"http://www.w3.org/2013/collation/UCA?strength=primary"';

describe('collation-key', () => {
  it('gives keys that order as the codepoint collation compares', () => {
    expect(evaluate('collation-key("é")')).toEqual(['xs:base64Binary w6k=']);
    expect(strings('string(collation-key("a") lt collation-key("b"))')).toEqual(['true']);
  });

  it('gives equal keys for strings a collation finds equal', () => {
    expect(strings(`string(collation-key("ABC", ${HTML}) eq collation-key("abc", ${HTML}))`)).toEqual(['true']);
  });

  it('gives a UCA collation keys that compare as it compares strings, in one evaluation (F&O §5.3.8)', () => {
    const keys = ['b', 'A', 'c', 'á', 'B', 'b'].map((text) => `collation-key("${text}", ${UCA})`);
    const order = `for $i in 1 to 5 return let $a := $keys[$i], $b := $keys[$i + 1] return if ($a lt $b) then '<' else if ($a eq $b) then '=' else '>'`;
    expect(strings(`let $keys := (${keys.join(', ')}) return ${order}`)).toEqual(['>', '<', '>', '<', '=']);
    expect(strings(`string(collation-key("Straße", ${UCA}) eq collation-key("strasse", ${UCA}))`)).toEqual(['true']);
  });

  it('gives no key of one evaluation to another string in the next, as keys hold only in one (F&O §5.3.8)', () => {
    const compiler = new XPathCompiler();
    const built = compiler.compile(`map { collation-key("a", ${UCA}): "a" }`).evaluate();
    const lookup = compiler.compile(`$keyed(collation-key("b", ${UCA}))`, { variables: ['keyed'] });
    expect(lookup.evaluate(null, { variables: { keyed: built } }).toArray()).toEqual([]);
  });
});
