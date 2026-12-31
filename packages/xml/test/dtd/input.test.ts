import { errorOf, parseAllModes } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';

describe('whitespace after the % of a parameter-entity declaration (§4.2 [72])', () => {
  it.each([
    ['NEL', '\u0085', 'WF_PE_IN_INTERNAL_SUBSET'],
    ['LS', '\u2028', 'WF_PE_IN_INTERNAL_SUBSET'],
    ['CR NEL', '\r\u0085', 'WF_DECLARATION'],
  ])('may be %s in an XML 1.1 internal subset, but not in XML 1.0 (XML 1.1 §2.11)', (_name, lineEnd, code) => {
    const document = `<!DOCTYPE a [<!ENTITY %${lineEnd}p "<!ENTITY e 'v'>">%p;]><a>&e;</a>`;
    expect(parseAllModes(`<?xml version="1.1"?>${document}`)).toBe('<a>v</a>');
    expect(errorOf(document).code).toBe(code);
  });

  it('may not be a NEL that a character reference put in replacement text (XML 1.1 §2.11)', () => {
    const subset = `<!ENTITY % q "<!ENTITY &#37;&#x85;p 'v'>">%q;`;
    expect(errorOf(`<?xml version="1.1"?><!DOCTYPE a [${subset}]><a/>`).code).toBe('WF_PE_IN_INTERNAL_SUBSET');
  });
});
