import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { fileResolver } from '@exemplarjs/xml/resolvers/file';
import { XPathCompiler } from '@/index';
import { directoryCollections } from '@/resolvers/directory';
import { BOOKS_XML, CONFIG_JSON, FEED_XML, NOTES_TEXT } from './fixtures.ts';
import { METHODS } from './methods.ts';

// The fixtures written to a directory, which the directory resolver needs: these tests run on Node only.
const root = mkdtempSync(path.join(tmpdir(), 'exemplar-xpath-'));
const shelf = path.join(root, 'shelf');
mkdirSync(shelf);
writeFileSync(path.join(shelf, 'feed.xml'), FEED_XML);
writeFileSync(path.join(shelf, 'books.xml'), BOOKS_XML);
writeFileSync(path.join(shelf, 'notes.txt'), NOTES_TEXT);
writeFileSync(path.join(shelf, 'config.json'), CONFIG_JSON);
const shelfURI = `${pathToFileURL(shelf).href}/`;

afterAll(() => {
  rmSync(root, { recursive: true });
});

const compiler = new XPathCompiler({ baseURI: shelfURI });

/** Resources read from the directory, its XML files a collection. */
const resources = {
  uriResolver: fileResolver({ root }),
  collectionResolver: directoryCollections({ root, select: '*.xml' }),
};

describe.each(METHODS)('directory collections, $name', (methods) => {
  it('reads the files a directory holds, in name order, as the collection of its URI', async () => {
    const executable = compiler.compile(
      `collection('${shelfURI}') ! name(*), uri-collection('${shelfURI}?select=*.(txt|json)') ! substring-after(., 'shelf/')`,
      { variables: [] }
    );
    expect(await methods.call('evaluateStrings', executable, null, { resources })).toEqual([
      'library',
      'feed',
      'config.json',
      'notes.txt',
    ]);
  });

  it('reads text and JSON files through the file resolver', async () => {
    const executable = compiler.compile("unparsed-text-lines('notes.txt')[last()], json-doc('config.json')?name", {
      variables: [],
    });
    expect(await methods.call('evaluateStrings', executable, null, { resources })).toEqual(['third line', 'exemplar']);
  });

  it('knows no collection outside its root', async () => {
    const executable = compiler.compile(`collection('${pathToFileURL(tmpdir()).href}')`, { variables: [] });
    await expect(methods.call('evaluate', executable, null, { resources })).rejects.toMatchObject({ code: 'FODC0002' });
  });
});
