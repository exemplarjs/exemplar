import { events, factory, type Files, MAIN, read, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';

const WITHOUT_FIXUPS = { settings: { fixupBaseURIs: false } };

/** An xi:include whose href is relative, so that what it includes shows its base URI. */
const INCLUDE = '<xi:include href="q.xml"/>';

describe('a relative href in an external entity (XInclude §4.1, XML Base §4.2)', () => {
  const FILES: Files = {
    'file:///doc/q.xml': '<in-doc/>',
    'file:///doc/base/q.xml': '<in-base/>',
    'file:///doc/ent/q.xml': '<in-ent/>',
    'file:///doc/ent/base/q.xml': '<in-ent-base/>',
    'file:///doc/ent/deep/q.xml': '<in-deep/>',
    'file:///doc/ent/q.txt': 'text',
    'file:///doc/q.txt': 'text beside the document',
    'file:///doc/ent/top.ent': INCLUDE,
    'file:///doc/ent/inside.ent': `<a>${INCLUDE}</a>`,
    'file:///doc/ent/based.ent': `<a xml:base="base/">${INCLUDE}</a>`,
    'file:///doc/ent/own.ent': '<xi:include xml:base="base/" href="q.xml"/>',
    'file:///doc/ent/outer.ent': `&deep;${INCLUDE}`,
    'file:///doc/ent/deep/deep.ent': INCLUDE,
    'file:///doc/ent/internal.ent': '&i;',
    'file:///doc/ent/text.ent': '<xi:include href="q.txt" parse="text"/>',
    'file:///doc/ent/fallback.ent': `<xi:include href="none.xml"><xi:fallback>${INCLUDE}</xi:fallback></xi:include>`,
  };
  const NAMES = ['top', 'inside', 'based', 'own', 'outer', 'internal', 'text', 'fallback'];
  const ENTITIES = NAMES.map((name) => `<!ENTITY ${name} SYSTEM "ent/${name}.ent">`).join('');
  const DTD = `<!DOCTYPE r [<!ENTITY i '${INCLUDE}'><!ENTITY deep SYSTEM "ent/deep/deep.ent">${ENTITIES}]>`;

  it.each([
    ['is resolved against the entity’s URI at its top', '&top;', '<in-ent></in-ent>'],
    ['is resolved against the entity’s URI inside an element of it', '&inside;', '<a><in-ent></in-ent></a>'],
    [
      'is resolved against an xml:base around it, resolved against the entity’s URI',
      '&based;',
      '<a xml:base="base/"><in-ent-base></in-ent-base></a>',
    ],
    ['is resolved against its own xml:base, resolved against the entity’s URI', '&own;', '<in-ent-base></in-ent-base>'],
    [
      'is not resolved against an xml:base around the reference to the entity',
      '<b xml:base="base/">&top;</b>',
      '<b xml:base="base/"><in-ent></in-ent></b>',
    ],
    ['is resolved against the innermost entity’s URI', '&outer;', '<in-deep></in-deep><in-ent></in-ent>'],
    [
      'is resolved against the URI of the entity an internal one is used in',
      '&internal;&i;',
      '<in-ent></in-ent><in-doc></in-doc>',
    ],
    ['is resolved so for text too', '&text;', 'text'],
    ['is resolved so in a fallback too', '&fallback;', '<in-ent></in-ent>'],
    ['leaves one after the entity to the document’s URI', `&top;${INCLUDE}`, '<in-ent></in-ent><in-doc></in-doc>'],
  ])('%s', (_what, content, expected) => {
    expect(read(FILES, `${DTD}<r ${XI}>${content}</r>`, WITHOUT_FIXUPS)).toBe(`<r ${XI}>${expected}</r>`);
  });
});

describe('a relative href in a fallback (XInclude §4.4, XML Base §4.2)', () => {
  it('is resolved against each xml:base around it in the document, the fallback’s included', () => {
    const files: Files = { 'file:///doc/a/b/c/q.xml': '<q/>', 'file:///doc/a/b/q.xml': '<q-above/>' };
    const fallback = `<xi:fallback xml:base="b/"><f><g xml:base="c/">${INCLUDE}</g>${INCLUDE}</f></xi:fallback>`;
    const text = `<r ${XI}><xi:include href="none.xml" xml:base="a/">${fallback}</xi:include></r>`;
    const content = '<g xml:base="c/"><q></q></g><q-above></q-above>';
    expect(read(files, text, WITHOUT_FIXUPS)).toBe(`<r ${XI}><f>${content}</f></r>`);
  });
});

describe('an href in a document whose source gives a base URI apart from its system id', () => {
  const FILES: Files = { 'file:///base/part.xml': '<based/>' };
  const REFERENCE = '<xi:include xpointer="element(/1/1)"/>';

  it.each([
    ['absolute', MAIN, 'file:///base/main.xml'],
    ['relative to the system id', 'file:///base/main/main.xml', '../'],
  ])('is resolved against the base URI, %s, also beside a reference into the document', (_kind, systemId, baseURI) => {
    const text = `<r ${XI}><a id="a"/><xi:include href="part.xml"/>${REFERENCE}</r>`;
    const reader = factory(FILES).createStreamReader({ text, systemId, baseURI });
    expect(events(reader)).toBe(`<r ${XI}><a id="a"></a><based xml:base="part.xml"></based><a id="a"></a></r>`);
  });
});

describe('an absolute href (XInclude §4.1)', () => {
  const FILES: Files = { 'file:///doc/part.xml': '<part/>' };
  const ABSOLUTE = '<xi:include href="file:///doc/part.xml"/>';

  it.each([
    ['an xml:base of no absolute URI', undefined, ' xml:base="doc.xml"'],
    ['a document of a relative URI', 'a/doc.xml', ''],
    ['a document of a relative URI with an xml:base', 'doc.xml', ' xml:base="in/"'],
  ])('is read under %s, which nothing can be resolved against', (_what, systemId, base) => {
    const text = `<r ${XI}${base}>${ABSOLUTE}</r>`;
    const source = systemId === undefined ? text : { text, systemId };
    expect(events(factory(FILES, WITHOUT_FIXUPS).createStreamReader(source))).toBe(`<r ${XI}${base}><part></part></r>`);
  });
});
