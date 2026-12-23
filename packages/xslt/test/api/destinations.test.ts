import { describe, expect, it } from 'vitest';
import { StringSink, XMLOutputFactory } from '@exemplarjs/writer';
import { ASYNC } from '@exemplarjs/xpath/internal';
import {
  ExemplarErrorCode,
  PromiseNotAwaitedError,
  type ResultDocument,
  type TemplateRunOptions,
  XsltCompiler,
  type XsltExecutable,
  XsltException,
} from '@/index';
import {
  codeOf,
  codeOfAsync,
  createCollectingListener,
  createResultCollector,
  parse,
  rootTemplate,
  stylesheet,
} from '../helpers/transform.ts';

/** A stylesheet that writes `<p/>` as its principal result and `<q/>` to `two.xml`. */
const TWO_RESULTS = new XsltCompiler().compile(
  stylesheet(
    `<xsl:template match="/" name="main"><p/><xsl:result-document href="two.xml"><q/></xsl:result-document></xsl:template>`
  )
);

/** A stylesheet whose rule for the document runs `body`. */
const compiled = (body: string): XsltExecutable => new XsltCompiler().compile(stylesheet(rootTemplate(body)));

/** What a run writes to a stream writer, by the synchronous method or the asynchronous one. */
async function written(executable: XsltExecutable, options: TemplateRunOptions = {}, isAsync = false): Promise<string> {
  const sink = new StringSink();
  const writer = new XMLOutputFactory().createStreamWriter(sink);
  const source = parse('<a/>');
  if (isAsync) await executable.transformToWriterAsync(writer, source, options);
  else executable.transformToWriter(writer, source, options);
  writer.flush();
  return sink.toString();
}

describe('secondary results reach the handler from every method', () => {
  it('from transformToWriter and transformToWriterAsync', async () => {
    for (const isAsync of [false, true]) {
      const { options, results } = createResultCollector();
      expect(await written(TWO_RESULTS, options, isAsync)).toBe('<p/>');
      expect(results).toEqual(['two.xml=<q/>']);
    }
  });

  it('from applyTemplates and callTemplate', () => {
    const applied = createResultCollector();
    TWO_RESULTS.applyTemplates([parse('<a/>')], applied.options);
    const called = createResultCollector();
    TWO_RESULTS.callTemplate('main', called.options);
    expect([applied.results, called.results]).toEqual([['two.xml=<q/>'], ['two.xml=<q/>']]);
  });
});

describe('a resultDocumentHandler that gives promises', () => {
  /** A stylesheet that writes `a.xml`, then `b.xml`. */
  const TWO_RESULT_DOCUMENTS = compiled(
    '<xsl:for-each select="\'a\', \'b\'"><xsl:result-document href="{.}.xml"/></xsl:for-each>'
  );
  const source = parse('<a/>');

  /** Creates a handler that awaits a timer for each result, and the log of starts and ends it has seen. */
  function createSlowHandler(): { resultDocumentHandler: (result: ResultDocument) => Promise<void>; seen: string[] } {
    const seen: string[] = [];
    const resultDocumentHandler = async ({ uri }: ResultDocument): Promise<void> => {
      seen.push(`start ${uri}`);
      await new Promise((resolve) => setTimeout(resolve, 0));
      seen.push(`end ${uri}`);
    };
    return { resultDocumentHandler, seen };
  }

  it.each<[string, (options: TemplateRunOptions) => Promise<unknown>]>([
    ['transformAsync', (options) => TWO_RESULT_DOCUMENTS.transformAsync(source, options)],
    ['transformToDocumentAsync', (options) => TWO_RESULT_DOCUMENTS.transformToDocumentAsync(source, options)],
    ['transformToWriterAsync', (options) => written(TWO_RESULT_DOCUMENTS, options, ASYNC)],
    ['applyTemplatesAsync', (options) => TWO_RESULT_DOCUMENTS.applyTemplatesAsync([source], options)],
  ])('is awaited by %s, one result at a time', async (_, run) => {
    const { resultDocumentHandler, seen } = createSlowHandler();
    await run({ resultDocumentHandler });
    expect(seen).toEqual(['start a.xml', 'end a.xml', 'start b.xml', 'end b.xml']);
  });

  it('ends the run with what it rejects with, and is given no more results', async () => {
    const failure = new Error('disk full');
    const uris: string[] = [];
    const resultDocumentHandler = ({ uri }: ResultDocument): Promise<void> => {
      uris.push(uri);
      return Promise.reject(failure);
    };
    await expect(TWO_RESULT_DOCUMENTS.transformAsync(source, { resultDocumentHandler })).rejects.toBe(failure);
    expect(uris).toEqual(['a.xml']);
  });

  it('is refused by the synchronous methods', () => {
    const resultDocumentHandler = (): Promise<void> => Promise.reject(new Error('dropped'));
    expect(() => TWO_RESULT_DOCUMENTS.transform(source, { resultDocumentHandler })).toThrow(PromiseNotAwaitedError);
  });

  it('may return a thenable, which the async methods await and the synchronous ones refuse', async () => {
    const handledUris: string[] = [];
    const resultDocumentHandler = ({ uri }: ResultDocument): PromiseLike<void> => {
      const query = Promise.resolve();
      // eslint-disable-next-line unicorn/no-thenable -- an object of the kind tested
      return { then: (...reactions) => query.then(() => void handledUris.push(uri)).then(...reactions) };
    };
    await TWO_RESULT_DOCUMENTS.transformAsync(source, { resultDocumentHandler });
    expect(handledUris).toEqual(['a.xml', 'b.xml']);
    expect(() => TWO_RESULT_DOCUMENTS.transform(source, { resultDocumentHandler })).toThrow(PromiseNotAwaitedError);
  });
});

describe('secondary results with no handler', () => {
  it.each([
    [['a.xml', 'b.xml'], '(2): a.xml, b.xml'],
    [['a', 'b', 'c', 'd', 'e', 'f'], '(6): a, b, c, d, e, …'],
  ])('are warned of once, naming the first of %j', (uris, named) => {
    const body = uris.map((uri) => `<xsl:result-document href="${uri}"><q/></xsl:result-document>`).join('');
    const { listener, warnings } = createCollectingListener();
    compiled(body).transform(parse('<a/>'), { listener });
    expect(warnings.map((warning) => warning.message)).toEqual([
      `${ExemplarErrorCode.RESULT_DOCUMENTS_DROPPED}: Result documents dropped, as the run has no resultDocumentHandler ${named}`,
    ]);
  });
});

describe('xsl:result-document with no href in a run written to a stream writer', () => {
  it('writes the principal result', async () => {
    expect(await written(compiled('<xsl:result-document><q/></xsl:result-document>'))).toBe('<q/>');
  });

  it('raises XTDE1490 inside an element, or after the principal result has content', async () => {
    const nested = compiled('<p><xsl:result-document><q/></xsl:result-document></p>');
    const after = compiled('<p/><xsl:result-document><q/></xsl:result-document>');
    expect(await codeOfAsync(() => written(nested))).toBe('XTDE1490');
    expect(await codeOfAsync(() => written(after))).toBe('XTDE1490');
  });
});

describe('a run written to a stream writer with result documents whose href is computed', () => {
  it('writes the principal result as it is constructed', () => {
    const executable = compiled(`<p/><xsl:result-document href="{'two'}.xml"><q/></xsl:result-document>
      <xsl:message>after p</xsl:message>`);
    const sink = new StringSink();
    const writer = new XMLOutputFactory().createStreamWriter(sink);
    let writtenAtMessage = '';
    const listener = { message: () => void (writtenAtMessage = (writer.flush(), sink.toString())) };
    executable.transformToWriter(writer, parse('<a/>'), { listener });
    expect(writtenAtMessage).toBe('<p/>');
  });

  it('writes the principal result where a computed href is empty, and raises XTDE1490 inside an element', async () => {
    expect(await written(compiled(`<xsl:result-document href="{''}"><q/></xsl:result-document>`))).toBe('<q/>');
    const nested = compiled(`<p><xsl:result-document href="{''}"><q/></xsl:result-document></p>`);
    expect(await codeOfAsync(() => written(nested))).toBe('XTDE1490');
  });
});

describe('errors of the output definition', () => {
  /** A stylesheet whose output definition names an encoding no serializer has. */
  const executable = new XsltCompiler().compile(
    stylesheet('<xsl:output encoding="klingon"/><xsl:template match="/"><r/></xsl:template>')
  );

  it('reach the listener', () => {
    const reportedCodes: string[] = [];
    const listener = { error: (error: { code: string }) => void reportedCodes.push(error.code) };
    expect(codeOf(() => executable.transform(parse('<a/>'), { listener }))).toBe('SESU0007');
    expect(reportedCodes).toEqual(['SESU0007']);
  });

  it('reach the listener and the caller as the same XsltException', () => {
    const reported: unknown[] = [];
    const listener = { error: (error: unknown) => void reported.push(error) };
    let caught: unknown;
    try {
      executable.transform(parse('<a/>'), { listener });
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(XsltException);
    expect(reported).toEqual([caught]);
  });
});

/** The principal result serialized by a stylesheet whose only `xsl:output` has the attributes given. */
const serializedWith = (attributes: string, body: string): string =>
  new XsltCompiler()
    .compile(
      `<xsl:stylesheet version="3.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
        <xsl:output ${attributes}/><xsl:template match="/">${body}</xsl:template></xsl:stylesheet>`
    )
    .transform(parse('<a/>'));

describe('a principal result serialized as it is constructed, by the method its output definition names', () => {
  it.each([
    ['XML', 'encoding="US-ASCII" cdata-section-elements="c"', '<r a="é"><c>x</c><xsl:comment>c</xsl:comment></r>'],
    ['HTML', 'indent="no"', '<html><head/><body><br/><script>a &lt; b</script></body></html>'],
    ['XHTML', 'indent="no"', '<html xmlns="http://www.w3.org/1999/xhtml"><head/><body><br/></body></html>'],
  ])('is what the %s method chosen by default writes', (method, attributes, body) => {
    const named = serializedWith(`method="${method.toLowerCase()}" ${attributes}`, body);
    expect(named).toBe(serializedWith(attributes, body));
    expect(named).not.toBe('');
  });
});
