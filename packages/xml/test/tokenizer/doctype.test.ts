import { errorOf, reader, recording } from '@test/helpers/parse';
import { describe, expect, it } from 'vitest';
import type { InputOptions } from '@/index';

/** The public and system identifiers a document's DOCTYPE gives. */
function externalId(xml: string, options?: InputOptions): (string | undefined)[] {
  const r = reader(xml, options);
  r.next();
  const { publicId, systemId } = r.doctype();
  return [publicId, systemId];
}

describe("line ends in a DOCTYPE's identifiers", () => {
  it.each([
    ['CR LF', '\r\n'],
    ['CR', '\r'],
  ])('turns %s into LF (§2.11)', (_name, lineEnd) => {
    const document = `<!DOCTYPE a PUBLIC "p${lineEnd}q" "s${lineEnd}t"><a/>`;
    expect(externalId(document)).toEqual(['p q', 's\nt']);
  });

  it.each([
    ['NEL', '\u0085'],
    ['LS', '\u2028'],
    ['CR NEL', '\r\u0085'],
  ])('turns %s into LF in XML 1.1 only (XML 1.1 §2.11)', (_name, lineEnd) => {
    const document = `<!DOCTYPE a PUBLIC "p${lineEnd}q" "s${lineEnd}t"><a/>`;
    expect(externalId(`<?xml version="1.1"?>${document}`)).toEqual(['p q', 's\nt']);
    expect(errorOf(document).code).toBe('WF_DOCTYPE');
  });
});

describe("whitespace in a DOCTYPE's identifiers", () => {
  it('is normalized in the public identifier alone, which a resolver gets normalized too (§4.2.2)', () => {
    const { requests, resolver } = recording(() => ({ text: '' }));
    const options: InputOptions = { accessExternalDTD: 'all', entityResolver: resolver };
    expect(externalId('<!DOCTYPE a PUBLIC " x\n  y " " s  t "><a/>', options)).toEqual(['x y', ' s  t ']);
    expect(requests).toMatchObject([{ publicId: 'x y', systemId: ' s  t ' }]);
  });
});
