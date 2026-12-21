import { describe, expect, it } from 'vitest';
import { Axis, NodeKind, type XdmNode } from '@exemplarjs/xdm';
import type { Location, Resolution } from '@exemplarjs/xml';
import { PromiseNotAwaitedError, XPathException } from '@exemplarjs/xpath';
import { ASYNC, SYNCHRONOUS } from '@exemplarjs/xpath/internal';
import { XsltCompiler } from '@/index';
import { type LoadedModule, type ModuleReader, StylesheetLoader, ModuleLoadFailure } from '@/stylesheet/loader';
import { BASE_URI, parse, causeStackOverflow, stylesheet, XSL_NAMESPACE_DECLARATION } from '../helpers/transform.ts';

describe('stylesheet modules a resolver gives', () => {
  it('are read in the encoding the resolver says they are in', () => {
    const module = stylesheet('<xsl:template match="/">café</xsl:template>');
    const bytes = Uint8Array.from(module, (character) => character.codePointAt(0) as number);
    const uriResolver = {
      resolve: () => ({ bytes, encoding: 'ISO-8859-1', systemId: 'http://example.com/latin.xsl' }),
    };
    const executable = new XsltCompiler({ resources: { uriResolver } }).compile(
      stylesheet('<xsl:include href="latin.xsl"/>')
    );
    expect(executable.transform(parse('<doc/>'))).toBe('café');
  });
});

describe('a stylesheet module read into a tree', () => {
  it('holds no comments or processing instructions, and the text around them is one text node (XSLT §4.3)', () => {
    const text = stylesheet('<!--a--><xsl:template match="/">x<!--b-->y<?p q?>z</xsl:template><?r?>');
    const { document } = new StylesheetLoader(undefined).load(text, SYNCHRONOUS) as LoadedModule;
    const nodes = [...document.axis(Axis.DESCENDANT)];
    expect(
      nodes.filter((node) => node.kind === NodeKind.COMMENT || node.kind === NodeKind.PROCESSING_INSTRUCTION)
    ).toEqual([]);
    const template = nodes.find((node) => node.localName === 'template');
    expect(template?.children().map((child) => child.stringValue)).toEqual(['xyz']);
  });
});

/** A module whose `xsl:value-of` selects `$v + 1`, as text. */
const MODULE_TEXT = stylesheet('<xsl:template match="/"><xsl:value-of select="$v + 1"/></xsl:template>');

/** Where the `xsl:value-of` of a loaded module starts. */
function valueOfStart(module: LoadedModule): Location {
  const valueOf = [...module.document.axis(Axis.DESCENDANT)].find((node) => node.localName === 'value-of') as XdmNode;
  return module.locations[valueOf.index] as Location;
}

/** A loader whose resolver returns what `resolve` returns for any reference, counting its calls. */
function loaderWithResolver(resolve: () => Resolution): { loader: StylesheetLoader; calls: () => number } {
  let count = 0;
  const resolver = {
    resolve: (): Resolution => {
      count++;
      return resolve();
    },
  };
  return { loader: new StylesheetLoader(resolver), calls: () => count };
}

describe('the locations of attribute values, found by reading a module again', () => {
  it('give the line and column of a character, cached for each attribute and character', () => {
    const module = new StylesheetLoader(undefined).load(MODULE_TEXT, SYNCHRONOUS) as LoadedModule;
    const reader = module.reader as ModuleReader;
    const start = valueOfStart(module);
    const found = reader.attributeValueLocation(start, 'select', '$v + 1', 1);
    const lineText = MODULE_TEXT.split('\n')[start.line - 1] as string;
    // Character 1 of the value is the v after the $, one column past it.
    expect(found).toMatchObject({ line: start.line, column: lineText.indexOf('$v') + 2 });
    expect(reader.attributeValueLocation(start, 'select', '$v + 1', 1)).toBe(found);
  });

  it('are not found for a value the module no longer gives there, or for an attribute it does not have', () => {
    const module = new StylesheetLoader(undefined).load(MODULE_TEXT, SYNCHRONOUS) as LoadedModule;
    const reader = module.reader as ModuleReader;
    const start = valueOfStart(module);
    expect(reader.attributeValueLocation(start, 'select', 'shadowed', 1)).toBe(undefined);
    expect(reader.attributeValueLocation(start, 'separator', '$v + 1', 1)).toBe(undefined);
  });

  it('are not found once the source is released, for a module that came from no resolver', () => {
    const module = new StylesheetLoader(undefined).load(MODULE_TEXT, SYNCHRONOUS) as LoadedModule;
    const reader = module.reader as ModuleReader;
    reader.release();
    expect(reader.attributeValueLocation(valueOfStart(module), 'select', '$v + 1', 1)).toBe(undefined);
  });

  it('are found through the resolver once the source is released, without the fragment its system ID ends with', () => {
    const systemId = `${BASE_URI}m.xsl`;
    const { loader, calls } = loaderWithResolver(() => ({ text: MODULE_TEXT, systemId: `${systemId}#` }));
    const module = loader.resolve('m.xsl', undefined, SYNCHRONOUS) as LoadedModule;
    const reader = module.reader as ModuleReader;
    reader.release();
    const found = reader.attributeValueLocation(valueOfStart(module), 'select', '$v + 1', 0);
    expect(found?.systemId).toBe(systemId);
    expect(calls()).toBe(2);
  });

  it.each<[string, () => Resolution]>([
    ['a promise', () => Promise.resolve({ text: MODULE_TEXT })],
    ['nothing', () => undefined],
    ['no content', () => ({ systemId: `${BASE_URI}m.xsl` })],
    ['text that is no longer well-formed', () => ({ text: '<xsl:stylesheet' })],
    ['a module that no longer has the element', () => ({ text: stylesheet('') })],
  ])('are not found when the resolver now answers with %s', (_, answer) => {
    let isFirst = true;
    const { loader } = loaderWithResolver(() => {
      const first = isFirst;
      isFirst = false;
      return first ? { text: MODULE_TEXT } : answer();
    });
    const module = loader.resolve('m.xsl', undefined, SYNCHRONOUS) as LoadedModule;
    const reader = module.reader as ModuleReader;
    reader.release();
    expect(reader.attributeValueLocation(valueOfStart(module), 'select', '$v + 1', 0)).toBe(undefined);
  });
});

describe('modules read from a source', () => {
  it('can be read again from text or bytes, and not from a stream', async () => {
    const loader = new StylesheetLoader(undefined);
    const bytes = new TextEncoder().encode(MODULE_TEXT);
    expect((loader.load(bytes, SYNCHRONOUS) as LoadedModule).reader).toBeDefined();
    const stream = new Blob([bytes]).stream();
    const streamed = await loader.load(stream, ASYNC);
    expect(streamed.reader).toBe(undefined);
  });

  it('are the element a fragment identifier names, or the whole document when it names none (XSLT §3.12)', () => {
    const text = `<doc><xsl:stylesheet xml:id="s" version="3.0" ${XSL_NAMESPACE_DECLARATION}/></doc>`;
    const loader = new StylesheetLoader(undefined);
    expect((loader.load(text, SYNCHRONOUS, 's') as LoadedModule).embeddedElement?.localName).toBe('stylesheet');
    expect(
      (loader.load({ text, systemId: `${BASE_URI}d.xml#s` }, SYNCHRONOUS) as LoadedModule).embeddedElement?.localName
    ).toBe('stylesheet');
    expect((loader.load(text, SYNCHRONOUS, 'missing') as LoadedModule).embeddedElement).toBe(undefined);
  });
});

describe('modules a loader resolves', () => {
  it('are none without a resolver', () => {
    expect(new StylesheetLoader(undefined).resolve('m.xsl', undefined, SYNCHRONOUS)).toBeInstanceOf(ModuleLoadFailure);
  });

  it('are none for an answer with no content', () => {
    const { loader } = loaderWithResolver(() => ({ systemId: `${BASE_URI}m.xsl` }));
    expect(loader.resolve('m.xsl', BASE_URI, SYNCHRONOUS)).toMatchObject({
      reason: `the uriResolver supplies nothing at ${BASE_URI}m.xsl`,
      cause: undefined,
    });
  });

  it('are none for what a resolver throws, whatever it is, but for a full call stack', () => {
    const resolveWhenResolverThrows = (thrown: unknown) =>
      loaderWithResolver(() => {
        throw thrown;
      }).loader.resolve('m.xsl', undefined, SYNCHRONOUS);
    const own = new XPathException('FOER0000', 'own');
    expect(resolveWhenResolverThrows(own)).toMatchObject({ reason: own.message, cause: own });
    expect(resolveWhenResolverThrows('refused')).toMatchObject({ reason: 'refused', cause: 'refused' });
    const overflow = causeStackOverflow();
    expect(() => resolveWhenResolverThrows(overflow)).toThrow(overflow as Error);
  });

  it('are the whole document for an empty fragment, and none for a fragment that names no element', () => {
    const { loader } = loaderWithResolver(() => ({
      text: `<doc><xsl:stylesheet xml:id="s" version="3.0" ${XSL_NAMESPACE_DECLARATION}/></doc>`,
    }));
    expect((loader.resolve('d.xml#', undefined, SYNCHRONOUS) as LoadedModule).embeddedElement).toBe(undefined);
    expect(loader.resolve('d.xml#missing', undefined, SYNCHRONOUS)).toBeInstanceOf(ModuleLoadFailure);
  });

  it('raise PromiseNotAwaitedError for an async resolver, unless read asynchronously', async () => {
    const { loader } = loaderWithResolver(() => Promise.resolve({ text: MODULE_TEXT }));
    expect(() => loader.resolve('m.xsl', undefined, SYNCHRONOUS)).toThrow(PromiseNotAwaitedError);
    expect(() => loader.resolve('m.xsl', undefined, SYNCHRONOUS)).toThrow(
      'A resolver returned a promise, which only compileAsync awaits'
    );
    const module = (await loader.resolve('m.xsl', undefined, ASYNC)) as LoadedModule;
    expect(module.document.children()[0]?.localName).toBe('stylesheet');
  });
});
