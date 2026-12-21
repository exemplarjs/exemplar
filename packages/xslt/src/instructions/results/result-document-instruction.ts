import { EMPTY_SEQUENCE } from '@exemplarjs/xdm';
import type { Location } from '@exemplarjs/xml';
import { isURIReference, trimWhitespace } from '@exemplarjs/xml/internal';
import {
  after,
  type Awaitable,
  type DynamicContext,
  type EvaluationContext,
  expandedKey,
} from '@exemplarjs/xpath/internal';
import type { StylesheetCompiler } from '@/compile/stylesheet-compiler';
import { dynamicError } from '@/errors';
import { computeIfAbsent } from '@/runtime/core';
import { type AttributeValue, CheckedReader, ConstantAttributeValue } from '@/runtime/expressions/attribute-values';
import type { ValueTemplate } from '@/runtime/expressions/value-templates';
import { type NameErrors, resolveName } from '@/runtime/names';
import { type Output, OutputRole } from '@/runtime/output/output';
import {
  applyParameterDocument,
  isAllowedOutputValue,
  outputAttributeValue,
  parameterDocumentKey,
  readParameterDocument,
} from '@/runtime/output/output-attributes';
import {
  type CharacterMap,
  type OutputAttributeValue,
  type OutputFormat,
  setOutputAttribute,
  setOutputParameter,
  usesSequenceOutput,
  withCharacterMap,
} from '@/runtime/output/output-format';
import { resultURIOf } from '@/runtime/output/principal-result';
import { SequenceOutput } from '@/runtime/output/sequence-output';
import { TreeOutput } from '@/runtime/output/tree-output';
import { callOf, withCall } from '@/runtime/templates/template-call';
import { type Transform, transformOf } from '@/runtime/transform/transform';
import { BodyInstruction, type Instruction, runInstruction } from '../instruction.ts';

const { FINAL, STAGED } = OutputRole;

/** The errors for the name of an output definition: one that is not a name, and one whose prefix is not declared. */
const FORMAT_NAME_ERRORS = { invalid: 'XTDE1460', unbound: 'XTDE0290' } as const;

/** What no parameter document gives. */
const NO_PARAMETERS: OutputFormat = new Map();

/**
 * What reads a serialization attribute of `xsl:result-document`: a value the parameter may have, with the element
 * names it lists or the method it names resolved where it is written.
 */
export class OutputAttributeReader extends CheckedReader<OutputAttributeValue> {
  readonly name: string;
  readonly namespaces: ReadonlyMap<string, string>;
  readonly location: Location | undefined;

  constructor(
    attribute: string,
    name: string,
    namespaces: ReadonlyMap<string, string>,
    location: Location | undefined
  ) {
    super(attribute);
    this.name = name;
    this.namespaces = namespaces;
    this.location = location;
  }

  parse(text: string, codes: NameErrors): OutputAttributeValue | undefined {
    const { name } = this;
    if (!isAllowedOutputValue(name, text)) return undefined;
    return outputAttributeValue(name, text, this.namespaces, this.location, codes);
  }
}

/** A serialization attribute of `xsl:result-document`: the parameter it sets, and its value. */
export interface ResultFormatAttribute {
  readonly name: string;
  readonly value: AttributeValue<OutputAttributeValue>;
}

/**
 * What gives the output format of one `xsl:result-document`: the definition it names, its own attributes and a
 * parameter document, with what each is found or resolved among in the package.
 */
export interface ResultFormatConfig {
  readonly format: ValueTemplate | undefined;
  readonly attributes: readonly ResultFormatAttribute[];
  readonly parameterDocument: ValueTemplate | undefined;
  readonly characterMapKeys: readonly string[];
  /** Where a computed `format` is resolved and a parameter document read from: the namespaces and base URI where it is written. */
  readonly evaluationContext: EvaluationContext;
  readonly location: Location | undefined;
  readonly outputs: ReadonlyMap<string, OutputFormat>;
  readonly characterMaps: ReadonlyMap<string, CharacterMap>;
  /** What a run keeps the parameter documents the stylesheet's instructions read under. */
  readonly documentCacheKey: object;
  readonly readDocument: StylesheetCompiler['readDocument'];
}

/**
 * The output format of one `xsl:result-document`: the output definition it names, with its own attributes over it,
 * then its parameter document's; a promise while that document waits. Built once when all that gives it is constant.
 */
export class ResultFormat {
  readonly #config: ResultFormatConfig;
  readonly #isConstant: boolean;
  #constantFormat: Awaitable<OutputFormat> | undefined;

  constructor(cfg: ResultFormatConfig) {
    this.#config = cfg;
    const { format, attributes, parameterDocument } = cfg;
    this.#isConstant =
      (format === undefined || format.constantText !== undefined) &&
      parameterDocument === undefined &&
      attributes.every(({ value }) => value instanceof ConstantAttributeValue);
  }

  evaluate(context: DynamicContext): Awaitable<OutputFormat> {
    if (!this.#isConstant) return this.#evaluate(context);
    this.#constantFormat ??= this.#evaluate(context);
    return this.#constantFormat;
  }

  /** Builds the format from its attributes as they are in a context. */
  #evaluate(context: DynamicContext): Awaitable<OutputFormat> {
    const { format, parameterDocument } = this.#config;
    const definition = this.#definitionNamed(trimWhitespace(format?.evaluateAsString(context)));
    const pendingDocument =
      parameterDocument === undefined
        ? NO_PARAMETERS
        : this.#readParameterDocument(parameterDocument.evaluateAsString(context), transformOf(context));
    return after(pendingDocument, (parameters) => this.#build(definition, parameters, context));
  }

  /** The output definition a name gives, the unnamed one for none; XTDE1460 for a name no definition has. */
  #definitionNamed(name: string | undefined): OutputFormat | undefined {
    const { evaluationContext, location, outputs } = this.#config;
    if (name === undefined) return outputs.get('');
    const resolved = resolveName(name, evaluationContext.namespaces, '', FORMAT_NAME_ERRORS, location, 'format');
    return (
      outputs.get(expandedKey(resolved)) ?? dynamicError('XTDE1460', `There is no output definition named ${name}`)
    );
  }

  /** The definition with the instruction's own attributes over it, then the parameter document's, and its character maps. */
  #build(
    definition: OutputFormat | undefined,
    documentParameters: OutputFormat,
    context: DynamicContext
  ): OutputFormat {
    const { attributes, characterMapKeys, characterMaps } = this.#config;
    const format = new Map(definition);
    // Its element names are added to those of the output definition it names; `#absent` takes away a separator.
    for (const { name, value } of attributes) setOutputAttribute(format, name, value.valueOf(context));
    // Its character maps come after those of the output definition it names.
    setOutputParameter(format, 'use-character-maps', characterMapKeys);
    // The document's parameters take the place of the instruction's own.
    applyParameterDocument(format, documentParameters);
    return withCharacterMap(format, characterMaps) as OutputFormat;
  }

  /**
   * The parameter document the instruction names, read once in a run by href and base URI: the run keeps what the
   * stylesheet's instructions read under the stylesheet's table of parameter documents.
   */
  #readParameterDocument(href: string, transform: Transform): Awaitable<OutputFormat> {
    const { evaluationContext, location, documentCacheKey, readDocument } = this.#config;
    const cache = transform.computeIfAbsent(documentCacheKey, () => new Map<string, Awaitable<OutputFormat>>());
    const { baseURI } = evaluationContext;
    return computeIfAbsent(cache, parameterDocumentKey(href, baseURI), () =>
      after(readDocument?.(href, baseURI, transform.settings.isAsync, transform.resources), (document) =>
        readParameterDocument(href, document, location)
      )
    );
  }
}

/**
 * `xsl:result-document`, and EXSLT's `exsl:document`: a final result kept by its URI with its output format, or the
 * principal result for an href that is empty or names the base output URI. XTDE1480 where output is temporary,
 * XTDE1490 for a second result at one URI.
 */
export class ResultDocumentInstruction extends BodyInstruction {
  /** Whether it raises XTDE1480 where output is temporary; `exsl:document` may run there. */
  readonly rejectsTemporaryOutput: boolean;
  readonly href: ValueTemplate | undefined;
  readonly format: ResultFormat;

  constructor(
    location: Location | undefined,
    rejectsTemporaryOutput: boolean,
    href: ValueTemplate | undefined,
    format: ResultFormat,
    body: Instruction
  ) {
    super(location, body);
    this.rejectsTemporaryOutput = rejectsTemporaryOutput;
    this.href = href;
    this.format = format;
  }

  run(context: DynamicContext, out: Output): Awaitable<void> {
    if (this.rejectsTemporaryOutput && callOf(context).isTemporary)
      return dynamicError('XTDE1480', 'xsl:result-document cannot be used while output is temporary');
    return after(this.format.evaluate(context), (format) => this.write(context, out, format));
  }

  /** Writes the result to its URI, or as the principal result when the href names it, once its format is known. */
  write(context: DynamicContext, out: Output, format: OutputFormat): Awaitable<void> {
    const call = callOf(context);
    const { transform } = call;
    const { body } = this;
    const hrefText = trimWhitespace(this.href?.evaluateAsString(context)) ?? '';
    const { baseOutputURI } = transform.settings;
    if (!isURIReference(hrefText)) dynamicError('XTDE0030', `The href "${hrefText}" is not a URI reference`);
    const uri = resultURIOf(hrefText, baseOutputURI);
    if (uri === undefined) {
      // Its content is written to the principal result, whose URI current-output-uri gives there.
      const principalContext = withCall(context, call.withOutputURI(baseOutputURI));
      return transform.principalResult.write(format, out, (principal) =>
        runInstruction(body, principalContext, principal)
      );
    }
    if (transform.resultDocuments.has(uri)) return dynamicError('XTDE1490', `Two results are written to ${uri}`);
    if (transform.settings.resources.wasRequested(`document ${uri}`))
      return dynamicError('XTDE1500', `A result is written to ${uri}, which a document was read from`);
    // Claimed now, so that a result written to the same URI inside this one is found.
    transform.resultDocuments.set(uri, { uri, value: EMPTY_SEQUENCE, format });
    // Its content is written to the URI, which current-output-uri gives there.
    const resultContext = withCall(context, call.withOutputURI(uri));
    // Text written unescaped is kept for when the result is serialized.
    const result = usesSequenceOutput(format)
      ? new SequenceOutput(transform, STAGED, transform.unescapedRanges, uri)
      : TreeOutput.ofDocument(transform.names, FINAL, transform.unescapedRanges, uri);
    result.mayYield = out.mayYield;
    // A result that fails gives up its URI, so that nothing of it is left where its error is caught (XSLT §8.3.1).
    const releaseURI = (error: unknown): never => {
      transform.resultDocuments.delete(uri);
      throw error;
    };
    try {
      return after(runInstruction(body, resultContext, result), () => {
        transform.resultDocuments.set(uri, { uri, value: result.finishValue(), format });
      })?.catch(releaseURI);
    } catch (error) {
      return releaseURI(error);
    }
  }
}
