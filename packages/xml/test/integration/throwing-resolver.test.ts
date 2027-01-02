import { describe, expect, it } from 'vitest';
import { canonicalOf, canonicalOfAsync, writeEvent } from '@exemplarjs/test-support';
import { type EntityResolver, type InputOptions, type XMLError, XMLInputFactory } from '@/index';

/** Creates a reader, and returns a call that reads on to the end of the document and returns its canonical form. */
type OpenReader = (xml: string, options: InputOptions) => () => Promise<string>;

/** Options whose resolver answers with promises, which reject where it throws. */
function withPromises(options: InputOptions): InputOptions {
  const resolveEntity: EntityResolver['resolveEntity'] = async (request) =>
    options.entityResolver?.resolveEntity(request);
  return { ...options, entityResolver: { resolveEntity } };
}

const openAsyncCursor: OpenReader = (xml, options) => {
  const reader = new XMLInputFactory(options).createAsyncStreamReader(xml);
  return () => canonicalOfAsync(reader);
};

const READERS: [string, OpenReader][] = [
  [
    'a cursor',
    (xml, options) => {
      const reader = new XMLInputFactory(options).createStreamReader(xml);
      return async () => canonicalOf(reader);
    },
  ],
  [
    'an event reader',
    (xml, options) => {
      const reader = new XMLInputFactory(options).createEventReader(xml);
      return async () => [...reader].map((event) => writeEvent(event)).join('');
    },
  ],
  ['an asynchronous cursor', openAsyncCursor],
  ['an asynchronous cursor whose resolver rejects', (xml, options) => openAsyncCursor(xml, withPromises(options))],
  [
    'an asynchronous event reader whose resolver rejects',
    (xml, options) => {
      const reader = new XMLInputFactory(withPromises(options)).createAsyncEventReader(xml);
      return async () => {
        let out = '';
        for await (const event of reader) out += writeEvent(event);
        return out;
      };
    },
  ],
];

/** Checks that a document whose resolver serves `files` and throws for `mod.ent` gives that error once, and then its content. */
async function expectReadOn(open: OpenReader, xml: string, files: Record<string, string>): Promise<void> {
  const entityResolver: EntityResolver = {
    resolveEntity: ({ systemId = '' }) => {
      if (systemId === 'mod.ent') throw new RangeError('refused');
      const text = files[systemId];
      return text === undefined ? undefined : { text };
    },
  };
  const codes: string[] = [];
  const report = (error: XMLError) => void codes.push(error.code);
  const errorHandler = { warning: report, error: report, fatalError: report };
  for (const [context, options] of [
    ['with an error handler', { entityResolver, errorHandler }],
    ['without an error handler', { entityResolver }],
  ] as const) {
    const readToEnd = open(xml, options);
    // eslint-disable-next-line no-await-in-loop -- one document at a time, so that a failure names its own
    await expect(readToEnd(), `${xml} ${context}`).rejects.toThrow(new RangeError('refused'));
    // eslint-disable-next-line no-await-in-loop -- as above
    await expect(readToEnd(), `${xml} ${context}`).resolves.toBe('<a><b></b></a>');
  }
  expect(codes, xml).toEqual([]);
}

describe('a document whose resolver throws for a parameter entity', () => {
  /** DTDs that are well-formed if the module is read, after its declaration. */
  const DTDS = [
    ['a content model', '%mod;<!ENTITY % content "b|c"><!ELEMENT a (%content;)*>'],
    ['a content model, declared in the module', '%mod;<!ELEMENT a (%content;)*>'],
    ['an attribute type', '%mod;<!ENTITY % type "CDATA"><!ATTLIST a x %type; #IMPLIED>'],
    ['a default declaration', '%mod;<!ENTITY % default "#IMPLIED"><!ATTLIST a x CDATA %default;>'],
    ['a conditional section', '%mod;<!ENTITY % included "INCLUDE"><![%included;[<!ELEMENT a ANY>]]>'],
    ['the value of another', '%mod;<!ENTITY % name "b"><!ENTITY % content "(%name;)"><!ELEMENT a %content;>'],
    ['declarations', '%mod;<!ENTITY % elements "<!ELEMENT a ANY>">%elements;'],
    [
      'a content model, after an attribute list with the module in it',
      '<!ATTLIST a %mod;><!ENTITY % content "(b)"><!ELEMENT a %content;>',
    ],
    ['a content model, with the module as its value', '<!ENTITY % content "%mod;"><!ELEMENT a %content;>'],
    [
      'a content model, with the module in the value of its value',
      '<!ENTITY % name "%mod;"><!ENTITY % content "(%name;)"><!ELEMENT a %content;>',
    ],
    ['declarations, with the module in its value', '<!ENTITY % element "<!ELEMENT a (%mod;)>">%element;'],
  ];

  describe.each(DTDS)('and whose DTD then uses an entity as %s', (_use, declarations) => {
    it.each(READERS)('is read on to its end by %s', async (_reader, open) => {
      const files = { 'a.dtd': `<!ENTITY % mod SYSTEM "mod.ent">${declarations}` };
      for (const declaration of ['', '<?xml version="1.0" standalone="yes"?>'])
        for (const doctype of ['SYSTEM "a.dtd"', '[<!ENTITY % dtd SYSTEM "a.dtd">%dtd;]'])
          // eslint-disable-next-line no-await-in-loop -- one document at a time, so that a failure names its own
          await expectReadOn(open, `${declaration}<!DOCTYPE a ${doctype}><a><b/></a>`, files);
    });
  });

  it.each(READERS)('is read on to its end by %s when its internal subset is left incomplete', async (_, open) => {
    const files = {
      'p.ent': '<!ENTITY % mod SYSTEM "mod.ent"><!ELEMENT b (%mod;)><!ENTITY % content "b">',
      'a.dtd': '<!ELEMENT a (%content;)>',
    };
    await expectReadOn(open, '<!DOCTYPE a SYSTEM "a.dtd" [<!ENTITY % p SYSTEM "p.ent">%p;]><a><b/></a>', files);
  });

  it.each(READERS)('is read on to its end by %s when a default value uses an entity of the module', async (_, open) => {
    const files = { 'a.dtd': '<!ENTITY % mod SYSTEM "mod.ent">%mod;<!ATTLIST a x CDATA "&e;">' };
    await expectReadOn(open, '<!DOCTYPE a SYSTEM "a.dtd"><a><b/></a>', files);
  });
});
