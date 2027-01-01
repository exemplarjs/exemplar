import { events, factory, type Files, included, MAIN, read, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import type { ResolveRequest } from '@exemplarjs/xml';

describe('the xml:base of included elements (XInclude §4.5.5)', () => {
  it('is absolute at the top of an external entity, whose URI a relative one would be taken against', () => {
    const files: Files = {
      'file:///doc/ent/x.ent':
        '<xi:include href="q.xml"/><a><xi:include href="q.xml"/></a>' +
        '<xi:include href="none.xml"><xi:fallback><f/></xi:fallback></xi:include><xi:include href="../same.xml"/>',
      'file:///doc/ent/q.xml': '<q/>',
      'file:///doc/same.xml': '<same xml:base="main.xml"/>',
    };
    const main = `<!DOCTYPE r [<!ENTITY x SYSTEM "ent/x.ent">]><r ${XI}>&x;</r>`;
    expect(included(files, main)).toBe(
      '<r><q xml:base="file:///doc/ent/q.xml"></q><a><q xml:base="q.xml"></q></a>' +
        '<f xml:base="file:///doc/ent/x.ent"></f><same xml:base="file:///doc/main.xml"></same></r>'
    );
  });

  it('is relative for an xi:include a pointer selects in the external entity it stands in', () => {
    const files: Files = {
      'file:///doc/ent/x.ent': '<a><xi:include href="k/q.xml"/></a><b><xi:include xpointer="element(/1/1/1)"/></b>',
      'file:///doc/ent/k/q.xml': '<q/>',
    };
    const main = `<!DOCTYPE r [<!ENTITY x SYSTEM "ent/x.ent">]><r ${XI}>&x;</r>`;
    expect(included(files, main)).toBe('<r><a><q xml:base="k/q.xml"></q></a><b><q xml:base="k/q.xml"></q></b></r>');
  });

  it.each([
    [
      'not added to an element that has the entity’s base URI anyway',
      '<s><t xml:id="t"/><xi:include xpointer="t"/></s>',
      '<s><t xml:id="t"></t><t xml:id="t"></t></s>',
    ],
    [
      'kept relative to the entity',
      '<s><t xml:id="t" xml:base="own/"/><xi:include xpointer="t"/></s>',
      '<s><t xml:base="own/" xml:id="t"></t><t xml:base="own/" xml:id="t"></t></s>',
    ],
    [
      'changed where its own gives the entity’s URI only in its place',
      '<s><w xml:base="a/"><t xml:id="t" xml:base="../e.xml"/></w><xi:include xpointer="t"/></s>',
      '<s><w xml:base="a/"><t xml:base="../e.xml" xml:id="t"></t></w><t xml:base="e.xml" xml:id="t"></t></s>',
    ],
  ])('is, in a reference within one external entity, %s', (_what, entity, result) => {
    const main = `<!DOCTYPE r [<!ENTITY e SYSTEM "ent/e.xml">]><r ${XI}>&e;</r>`;
    expect(included({ 'file:///doc/ent/e.xml': entity }, main)).toBe(`<r>${result}</r>`);
  });

  it('is not added when neither the document nor its external entity has a URI', () => {
    const fallback = '<xi:include href="none.xml"><xi:fallback><f/></xi:fallback></xi:include>';
    const entityResolver = {
      resolveEntity: ({ systemId }: ResolveRequest) => (systemId === 'x.ent' ? { text: fallback } : undefined),
    };
    const reader = factory({}, { options: { entityResolver } }).createStreamReader(
      `<!DOCTYPE r [<!ENTITY x SYSTEM "x.ent">]><r ${XI}>&x;</r>`
    );
    expect(events(reader)).toBe(`<r ${XI}><f></f></r>`);
  });

  it('replaces one that gives the include parent’s base URI only where the element comes from', () => {
    const files: Files = { 'file:///doc/sub/up.xml': '<up xml:base="../main.xml"/>' };
    const fallback = '<xi:fallback xml:base="sub/"><f xml:base="../main.xml"/></xi:fallback>';
    const main = `<r ${XI}><xi:include href="sub/up.xml"/><xi:include href="none.xml">${fallback}</xi:include></r>`;
    expect(included(files, main)).toBe('<r><up xml:base="main.xml"></up><f xml:base="main.xml"></f></r>');
  });

  it('stays as written where the base URI around it is the include parent’s', () => {
    const main =
      `<r ${XI}><a><s xml:base="${MAIN}/../x/" k="1"/></a><xi:include xpointer="element(/1/1/1)"/>` +
      '<xi:include href="none.xml"><xi:fallback><f xml:base="./y/" k="1"/></xi:fallback></xi:include></r>';
    const s = `<s xml:base="${MAIN}/../x/" k="1"></s>`;
    expect(read({}, main)).toBe(`<r ${XI}><a>${s}</a>${s}<f xml:base="./y/" k="1"></f></r>`);
  });
});

describe('the fix-ups of a fallback’s elements (XInclude §4.5.5, §4.5.6)', () => {
  const FILES: Files = {
    'file:///doc/sub/deep.xml': '<deep/>',
    'file:///doc/lang.xml': '<l xml:lang="EN"><m/></l>',
    'file:///doc/ns.xml': '<n:x xmlns:n="urn:n" xmlns="urn:d"><n:y><z/></n:y></n:x>',
  };

  it('give them, and what is included in them, the base URI that the xml:base of the xi: elements sets', () => {
    const main =
      `<r ${XI} xml:base="x/"><xi:include href="missing.xml" xml:base="../"><xi:fallback xml:base="sub/">t<a/>` +
      '<b xml:base="b/"/><c><xi:include href="deep.xml"/></c></xi:fallback></xi:include></r>';
    expect(included(FILES, main)).toBe(
      '<r xml:base="x/">t<a xml:base="../sub/"></a><b xml:base="../sub/b/"></b>' +
        '<c xml:base="../sub/"><deep xml:base="deep.xml"></deep></c></r>'
    );
    expect(included(FILES, main, { settings: { fixupBaseURIs: false } })).toBe(
      '<r xml:base="x/">t<a></a><b xml:base="b/"></b><c><deep></deep></c></r>'
    );
  });

  it('give them the language the xi: elements set, unless they have one', () => {
    const main = (include: string, fallback: string): string =>
      `<r ${XI} xml:lang="en"><xi:include href="missing.xml"${include}><xi:fallback${fallback}><a/>` +
      '<b xml:lang="de"/></xi:fallback></xi:include></r>';
    const french = '<r xml:lang="en"><a xml:lang="fr"></a><b xml:lang="de"></b></r>';
    const unchanged = '<r xml:lang="en"><a></a><b xml:lang="de"></b></r>';
    expect(included(FILES, main(' xml:lang="fr"', ''))).toBe(french);
    expect(included(FILES, main(' xml:lang="de"', ' xml:lang="fr"'))).toBe(french);
    expect(included(FILES, main('', ' xml:lang="EN"'))).toBe(unchanged);
    expect(included(FILES, main(' xml:lang="fr"', ''), { settings: { fixupLanguage: false } })).toBe(unchanged);
  });

  it('give what is included at the top of one all it needs under the parent of the xi:include it stands in for', () => {
    const main =
      `<r ${XI}><xi:include href="missing.xml"><xi:fallback xmlns:n="urn:n" xml:base="sub/" xml:lang="EN">` +
      '<xi:include href="deep.xml"/><xi:include href="../ns.xml" xpointer="element(/1/1)"/>' +
      '<xi:include href="../lang.xml" xpointer="element(/1/1)"/></xi:fallback></xi:include></r>';
    expect(read(FILES, main)).toBe(
      `<r ${XI}><deep xml:base="sub/deep.xml"></deep>` +
        '<n:y xmlns:n="urn:n" xmlns="urn:d" xml:base="ns.xml"><z></z></n:y>' +
        '<m xml:base="lang.xml" xml:lang="EN"></m></r>'
    );
  });
});
