import { describe, expect, it } from 'vitest';
import { XdmAtomicValue, XdmDocumentBuilder, type XdmNode } from '@exemplarjs/xdm';
import { ResolutionError, type URIResolver } from '@exemplarjs/xml';
import { collectionMap, XPathCompiler } from '@/index';
import { BOOKS, BOOKS_URI, collectionResolver, FEED_URI, fixtureResolver, NOTES_URI, SHELF_URI } from './fixtures.ts';
import { type AnyExecutable, METHODS } from './methods.ts';
import { COMPILER_OPTIONS, valueText } from './regimes.ts';

const compiler = new XPathCompiler(COMPILER_OPTIONS);

/** An expression compiled with no variables, as the methods run it. */
function compile(expression: string): AnyExecutable {
  return compiler.compile(expression, { variables: [] });
}

/** A document builder that counts the documents it builds, by either method. */
class CountingBuilder extends XdmDocumentBuilder {
  built = 0;

  override parse(...source: Parameters<XdmDocumentBuilder['parse']>): XdmNode {
    this.built += 1;
    return super.parse(...source);
  }

  override parseAsync(...source: Parameters<XdmDocumentBuilder['parseAsync']>): Promise<XdmNode> {
    this.built += 1;
    return super.parseAsync(...source);
  }
}

/** A URI resolver that refuses every URI, at once or with a rejected promise. */
function refusingResolver(promised: boolean): URIResolver {
  return {
    resolve: (href) => {
      const refusal = new ResolutionError('ACCESS_REFUSED', `${href} is refused`);
      if (promised) return Promise.reject(refusal);
      throw refusal;
    },
  };
}

describe.each(METHODS)('resources, $name', (methods) => {
  it('reads documents through the URI resolver, each once', async () => {
    const uriResolver = fixtureResolver(methods.promised);
    const builder = new CountingBuilder();
    const executable = compile(
      `doc('feed.xml') is doc('${FEED_URI}'), doc-available('feed.xml'), doc('books.xml')/*/name()`
    );
    const value = await methods.call('evaluate', executable, null, { resources: { uriResolver, builder } });
    expect(valueText(value)).toEqual(['xs:boolean true', 'xs:boolean true', 'xs:string library']);
    expect(uriResolver.asked.toSorted()).toEqual([BOOKS_URI, FEED_URI]);
    expect(builder.built).toBe(2);
  });

  it('gives the documents known in advance without asking the URI resolver', async () => {
    const uriResolver = fixtureResolver(methods.promised);
    const builder = new CountingBuilder();
    const resources = { uriResolver, builder, documents: new Map([[BOOKS_URI, BOOKS]]) };
    const value = await methods.call('evaluate', compile("doc('books.xml') is /"), BOOKS, { resources });
    expect(valueText(value)).toEqual(['xs:boolean true']);
    expect(builder.built).toBe(0);
    expect(uriResolver.asked).toEqual([]);
  });

  it('reads text through the URI resolver, once for each URI', async () => {
    const uriResolver = fixtureResolver(methods.promised);
    const executable = compile(
      "unparsed-text-lines('notes.txt')[1], unparsed-text-available('notes.txt'), json-doc('config.json')?tags?*"
    );
    expect(await methods.call('evaluateStrings', executable, null, { resources: { uriResolver } })).toEqual([
      'first line',
      'true',
      'xml',
      'xpath',
    ]);
    expect(uriResolver.asked.toSorted()).toEqual([`${COMPILER_OPTIONS.baseURI}config.json`, NOTES_URI]);
  });

  it.each([
    ["doc('feed.xml')", 'FODC0002'],
    ["unparsed-text('notes.txt')", 'FOUT1170'],
    ["json-doc('config.json')", 'FOUT1170'],
    ['collection()', 'FODC0002'],
    ["uri-collection('shelf')", 'FODC0002'],
  ])('reads nothing for %s without a resolver, raising %s', async (expression, code) => {
    await expect(methods.call('evaluate', compile(expression), null, { resources: {} })).rejects.toMatchObject({
      code,
    });
  });

  it.each([
    ["doc('feed.xml')", 'FODC0002'],
    ["unparsed-text('notes.txt')", 'FOUT1170'],
  ])('raises %s for a URI the resolver refuses, raising %s', async (expression, code) => {
    const resources = { uriResolver: refusingResolver(methods.promised) };
    await expect(methods.call('evaluate', compile(expression), null, { resources })).rejects.toMatchObject({ code });
    const available = compile(`${expression.startsWith('doc') ? 'doc' : 'unparsed-text'}-available('${FEED_URI}')`);
    expect(await methods.call('evaluateBoolean', available, null, { resources })).toBe(false);
  });

  it('gives the collections of a collection map, by URI, the default by its URI, and items as they are', async () => {
    const resources = {
      uriResolver: fixtureResolver(methods.promised),
      collectionResolver: collectionResolver(methods.promised),
    };
    const executable = compile(
      "collection() ! name(*), collection('mixed')[. instance of xs:string], uri-collection('mixed')"
    );
    expect(await methods.call('evaluateStrings', executable, null, { resources })).toEqual([
      'library',
      'feed',
      'loose',
      FEED_URI,
    ]);
    const unknown = { collectionResolver: collectionMap({ [SHELF_URI]: [] }) };
    expect(
      await methods.call('evaluateStrings', compile("count(collection('shelf'))"), null, { resources: unknown })
    ).toEqual(['0']);
    await expect(methods.call('evaluate', compile('collection()'), null, { resources: unknown })).rejects.toMatchObject(
      { code: 'FODC0002' }
    );
  });

  it('gives a collection of documents and items given in place of URIs', async () => {
    const items = collectionMap({ 'urn:items': [BOOKS, XdmAtomicValue.integer(7n)] }, 'urn:items');
    const executable = compile('collection() ! (if (. instance of node()) then name(*) else . + 1)');
    expect(
      await methods.call('evaluateStrings', executable, null, { resources: { collectionResolver: items } })
    ).toEqual(['library', '8']);
  });
});
