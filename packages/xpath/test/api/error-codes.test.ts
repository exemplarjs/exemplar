import { describe, expect, it } from 'vitest';
import { QName } from '@exemplarjs/xml';
import { errorCodeOf, errorNameOf } from '@/api/error-codes';
import { ERROR_NAMESPACE } from '@/static/static-context';

describe('errorCodeOf', () => {
  it('gives a standard code by its local name, and any other as Q{uri}local', () => {
    expect(errorCodeOf({ namespaceURI: ERROR_NAMESPACE, localName: 'FOER0000' })).toBe('FOER0000');
    expect(errorCodeOf({ namespaceURI: 'urn:mine', localName: 'oops' })).toBe('Q{urn:mine}oops');
  });
});

describe('errorNameOf', () => {
  it('gives back the name a code was made from', () => {
    expect(errorNameOf('FOER0000')).toEqual(new QName(ERROR_NAMESPACE, 'FOER0000', 'err'));
    expect(errorNameOf('Q{urn:mine}oops')).toEqual(new QName('urn:mine', 'oops'));
    expect(errorCodeOf(errorNameOf('Q{urn:mine}oops'))).toBe('Q{urn:mine}oops');
  });
});
