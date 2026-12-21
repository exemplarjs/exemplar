import { describe, expect, it } from 'vitest';
import { StringSink, XMLOutputFactory } from '@exemplarjs/writer';
import { InvalidArgumentError, type RunOptions, type TransformOptions, XsltCompiler } from '@/index';
import { parse, stylesheet } from '../helpers/transform.ts';

const EXECUTABLE = new XsltCompiler().compile(
  stylesheet(`<xsl:template match="/" name="main"><r/></xsl:template>
    <xsl:function name="f:one" visibility="public"><xsl:sequence select="1"/></xsl:function>`)
);
const SOURCE = parse('<a/>');

/** A value for each option that some method does not take. */
const OPTION_VALUES = {
  initialMode: '#unnamed',
  initialTemplate: 'main',
  initialMatchSelection: [SOURCE],
  templateParameters: { p: 1 },
  tunnelParameters: { t: 1 },
  serialization: { indent: true },
  resultDocumentHandler: () => undefined,
  baseOutputURI: 'http://example.com/out.xml',
} satisfies TransformOptions;

/** Each method that does not take every option, run with the options given, which TypeScript would refuse. */
const METHODS: Readonly<Record<string, (options: RunOptions) => unknown>> = {
  transformToWriter: (options) =>
    EXECUTABLE.transformToWriter(new XMLOutputFactory().createStreamWriter(new StringSink()), SOURCE, options),
  applyTemplates: (options) => EXECUTABLE.applyTemplates([SOURCE], options),
  callTemplate: (options) => EXECUTABLE.callTemplate('main', options),
  callFunction: (options) => EXECUTABLE.callFunction('Q{urn:f}one', [], options),
};

describe('an option a method has no use for', () => {
  it.each<[string, readonly (keyof typeof OPTION_VALUES)[]]>([
    ['transformToWriter', ['serialization']],
    ['applyTemplates', ['initialTemplate', 'initialMatchSelection', 'serialization']],
    ['callTemplate', ['initialTemplate', 'initialMatchSelection', 'serialization']],
    ['callFunction', Object.keys(OPTION_VALUES) as (keyof typeof OPTION_VALUES)[]],
  ])('is refused by %s, and every other option accepted', (method, refused) => {
    const run = METHODS[method] as (options: RunOptions) => unknown;
    for (const [name, value] of Object.entries(OPTION_VALUES)) {
      const runWithOption = () => run({ [name]: value });
      if (refused.includes(name as keyof typeof OPTION_VALUES))
        expect(runWithOption).toThrow(new InvalidArgumentError(`${method} does not take the option ${name}`));
      else expect(runWithOption).not.toThrow();
    }
  });

  it('is named in one error with every other refused option, and is accepted when undefined', () => {
    const { initialTemplate, serialization } = OPTION_VALUES;
    expect(() => METHODS['callTemplate']?.({ initialTemplate, serialization } as RunOptions)).toThrow(
      'callTemplate does not take the options initialTemplate, serialization'
    );
    expect(() => METHODS['callTemplate']?.({ serialization: undefined } as RunOptions)).not.toThrow();
  });

  it('makes the asynchronous methods reject', async () => {
    const options = { serialization: {}, initialTemplate: 'main' } as RunOptions;
    const writer = new XMLOutputFactory().createStreamWriter(new StringSink());
    await expect(EXECUTABLE.transformToWriterAsync(writer, SOURCE, options)).rejects.toThrow(InvalidArgumentError);
    await expect(EXECUTABLE.applyTemplatesAsync([SOURCE], options)).rejects.toThrow(InvalidArgumentError);
    await expect(EXECUTABLE.callTemplateAsync('main', options)).rejects.toThrow(InvalidArgumentError);
    await expect(EXECUTABLE.callFunctionAsync('Q{urn:f}one', [], options)).rejects.toThrow(InvalidArgumentError);
  });

  it('is refused by TypeScript', () => {
    // @ts-expect-error -- callTemplate serializes nothing
    expect(() => EXECUTABLE.callTemplate('main', { serialization: {} })).toThrow(InvalidArgumentError);
    // @ts-expect-error -- applyTemplates starts at no named template
    expect(() => EXECUTABLE.applyTemplates([SOURCE], { initialTemplate: 'main' })).toThrow(InvalidArgumentError);
    // @ts-expect-error -- callFunction starts at no template
    expect(() => EXECUTABLE.callFunction('Q{urn:f}one', [], { templateParameters: {} })).toThrow(InvalidArgumentError);
  });
});
