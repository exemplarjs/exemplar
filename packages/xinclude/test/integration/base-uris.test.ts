import { elementBases, ROUTES } from '@test/helpers/trees';
import { factory, type Files, MAIN, XI } from '@test/helpers/xinclude';
import { describe, expect, it } from 'vitest';
import type { XIncludeOptions } from '@/index';

/** A document read from MAIN and the files it refers to, with the base URI each element of its trees then has. */
interface Case {
  readonly files: Files;
  readonly main: string;
  /** The base URI the document's source gives apart from its system id. */
  readonly baseURI?: string;
  readonly settings?: XIncludeOptions;
  readonly expected: readonly string[];
}

const WITHOUT_FIXUPS: XIncludeOptions = { fixupBaseURIs: false };

/** Files with external entities that hold an xi:include, two elements and a fallback. */
const ENTITY_FILES: Files = {
  'file:///doc/s/i.xml': '<!DOCTYPE i [<!ENTITY x SYSTEM "../e/two.ent">]><i>&x;</i>',
  'file:///doc/s/n.xml': '<n/>',
  'file:///doc/e/include.ent': '<xi:include href="../s/n.xml"/>',
  'file:///doc/e/two.ent': '<a/><n/>',
  'file:///doc/e/fallback.ent': '<xi:fallback><n/></xi:fallback>',
};
const ENTITIES = ['include', 'two', 'fallback'].map((name) => `<!ENTITY ${name} SYSTEM "e/${name}.ent">`).join('');

const CASES: Readonly<Record<string, Case>> = {
  'an element a pointer selects in an external entity of the document': {
    files: { 'file:///doc/ent/x.ent': '<a/><b/>' },
    main: `<!DOCTYPE r [<!ENTITY x SYSTEM "ent/x.ent">]><r ${XI}>&x;<xi:include xpointer="element(/1/2)"/><c/></r>`,
    expected: [
      `r ${MAIN}`,
      'a file:///doc/ent/x.ent',
      'b file:///doc/ent/x.ent',
      'b file:///doc/ent/x.ent',
      `c ${MAIN}`,
    ],
  },
  'what replaces an xi:include in an external entity': {
    files: {
      'file:///doc/ent/x.ent':
        '<xi:include href="sub/q.xml"/><a><xi:include href="sub/q.xml"/></a><xi:include xpointer="element(/1/1)"/>' +
        '<xi:include href="none.xml"><xi:fallback xml:base="sub/"><f/></xi:fallback></xi:include>',
      'file:///doc/ent/sub/q.xml': '<q/>',
    },
    main: `<!DOCTYPE r [<!ENTITY x SYSTEM "ent/x.ent">]><r ${XI}><c/>&x;<d/></r>`,
    expected: [
      `r ${MAIN}`,
      `c ${MAIN}`,
      'q file:///doc/ent/sub/q.xml',
      'a file:///doc/ent/x.ent',
      'q file:///doc/ent/sub/q.xml',
      `c ${MAIN}`,
      'f file:///doc/ent/sub/',
      `d ${MAIN}`,
    ],
  },
  'an external entity of an included document that holds the xi:include too': {
    files: {
      'file:///doc/e.ent': '<p>&x;</p>',
      'file:///doc/sub/part.xml': '<!DOCTYPE s [<!ENTITY x "<q/>"><!ENTITY e SYSTEM "../e.ent">]><s>&e;</s>',
    },
    main:
      `<!DOCTYPE r [<!ENTITY x "<xi:include ${XI.replaceAll('"', "'")} href='sub/part.xml'/>">` +
      '<!ENTITY e SYSTEM "e.ent">]><r>&e;</r>',
    expected: [
      `r ${MAIN}`,
      'p file:///doc/e.ent',
      's file:///doc/sub/part.xml',
      'p file:///doc/e.ent',
      'q file:///doc/e.ent',
    ],
  },
  'what a document includes whose source gives a base URI apart from its system id': {
    files: { 'file:///b/q.xml': '<q/>' },
    main: `<r ${XI}><xi:include href="q.xml"/></r>`,
    baseURI: 'file:///b/',
    expected: ['r file:///b/', 'q file:///b/q.xml'],
  },
  'what a document includes whose source gives a relative base URI': {
    files: { 'file:///q.xml': '<q/>' },
    main: `<r ${XI}><xi:include href="q.xml"/></r>`,
    baseURI: '../',
    expected: ['r file:///', 'q file:///q.xml'],
  },
  'an element in an external entity of an included document': {
    files: {
      'file:///doc/part.xml': '<!DOCTYPE p [<!ENTITY x SYSTEM "ent/x.ent">]><p>text&x;<c/></p>',
      'file:///doc/ent/x.ent': 'text<a/>',
    },
    main: `<r ${XI}><xi:include href="part.xml"/></r>`,
    expected: [`r ${MAIN}`, 'p file:///doc/part.xml', 'a file:///doc/ent/x.ent', 'c file:///doc/part.xml'],
  },
  'an element in an included document’s internal entity, named as an external one of the document': {
    files: { 'file:///doc/s/i.xml': '<!DOCTYPE i [<!ENTITY co "<n/>">]><i><k xml:base="q/">&co;</k></i>' },
    main: `<!DOCTYPE m [<!ENTITY co SYSTEM "e/m.ent">]><m ${XI}><xi:include href="s/i.xml"/></m>`,
    expected: [`m ${MAIN}`, 'i file:///doc/s/i.xml', 'k file:///doc/s/q/', 'n file:///doc/s/q/'],
  },
  'an element in an included document’s external entity, named as an internal one of the document': {
    files: {
      'file:///doc/s/i.xml': '<!DOCTYPE i [<!ENTITY co SYSTEM "e/c.ent">]><i><k xml:base="q/">&co;</k></i>',
      'file:///doc/s/e/c.ent': '<n/>',
    },
    main: `<!DOCTYPE m [<!ENTITY co "x">]><m ${XI}><xi:include href="s/i.xml"/></m>`,
    expected: [`m ${MAIN}`, 'i file:///doc/s/i.xml', 'k file:///doc/s/q/', 'n file:///doc/s/e/c.ent'],
  },
  'included content with a relative xml:base, in an external entity, which applies once': {
    files: {
      'file:///doc/ent/x.ent': '<xi:include href="file:///doc/ent/q.xml"/>',
      'file:///doc/ent/q.xml': '<q xml:base="sub/"><p xml:base="deep/"/></q>',
    },
    main: `<!DOCTYPE r [<!ENTITY x SYSTEM "ent/x.ent">]><r ${XI}>&x;</r>`,
    expected: [`r ${MAIN}`, 'q file:///doc/ent/sub/', 'p file:///doc/ent/sub/deep/'],
  },
  // With the fix-ups off, an included element's base URI is that of its place, which XInclude does not say.
  'what an xi:include in an external entity brings in, without fix-ups (exemplar’s choice)': {
    files: ENTITY_FILES,
    main: `<!DOCTYPE m [${ENTITIES}]><m ${XI}>&include;</m>`,
    settings: WITHOUT_FIXUPS,
    expected: [`m ${MAIN}`, 'n file:///doc/e/include.ent'],
  },
  'an element a pointer selects in an external entity of another document, without fix-ups': {
    files: ENTITY_FILES,
    main: `<!DOCTYPE m [${ENTITIES}]><m ${XI}><xi:include href="s/i.xml" xpointer="element(/1/2)"/></m>`,
    settings: WITHOUT_FIXUPS,
    expected: [`m ${MAIN}`, 'n file:///doc/e/two.ent'],
  },
  'an element a pointer selects in an external entity of the document, without fix-ups': {
    files: ENTITY_FILES,
    main: `<!DOCTYPE m [${ENTITIES}]><m ${XI}><k>&two;</k><xi:include xpointer="element(/1/1/2)"/></m>`,
    settings: WITHOUT_FIXUPS,
    expected: [
      `m ${MAIN}`,
      `k ${MAIN}`,
      'a file:///doc/e/two.ent',
      'n file:///doc/e/two.ent',
      'n file:///doc/e/two.ent',
    ],
  },
  'an element of a fallback in an external entity, without fix-ups': {
    files: ENTITY_FILES,
    main: `<!DOCTYPE m [${ENTITIES}]><m ${XI}><xi:include href="none.xml">&fallback;</xi:include></m>`,
    settings: WITHOUT_FIXUPS,
    expected: [`m ${MAIN}`, 'n file:///doc/e/fallback.ent'],
  },
  'an included document under an xml:base, without fix-ups (exemplar’s choice)': {
    files: { 'file:///doc/part.xml': '<p><q xml:base="deep/"/></p>' },
    main: `<r ${XI} xml:base="in/"><xi:include href="../part.xml"/></r>`,
    settings: WITHOUT_FIXUPS,
    expected: ['r file:///doc/in/', 'p file:///doc/in/', 'q file:///doc/in/deep/'],
  },
};

describe.each(ROUTES)('the base URIs in a tree with XInclude: %s', (_route, buildFrom) => {
  it.each(Object.keys(CASES))('are right for %s', async (name) => {
    const { files, main, baseURI, settings = {}, expected } = CASES[name] as Case;
    const source = { text: main, systemId: MAIN, ...(baseURI !== undefined && { baseURI }) };
    for (const coalescing of [false, true])
      for (const reportEntityBoundaries of [false, true]) {
        const inputFactory = factory(files, { settings, options: { coalescing, reportEntityBoundaries } });
        const bases = elementBases(await buildFrom(inputFactory, source));
        expect(bases, `coalescing ${coalescing}, boundaries ${reportEntityBoundaries}`).toEqual(expected);
      }
  });
});
