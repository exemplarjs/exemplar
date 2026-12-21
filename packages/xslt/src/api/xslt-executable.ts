import type { StreamWriter } from '@exemplarjs/writer';
import {
  EMPTY_SEQUENCE,
  type ExpandedName,
  isNode,
  NodeKind,
  type XdmItem,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { itemsOf, SingletonSequence } from '@exemplarjs/xdm/internal';
import type { ResourceOptions } from '@exemplarjs/xpath';
import {
  after,
  ASYNC,
  type Awaitable,
  ResourcePool,
  SYNCHRONOUS,
  toExpandedKey,
  valueFromJS,
} from '@exemplarjs/xpath/internal';
import type { CompiledStylesheet } from '@/api/compiled-stylesheet';
import { deliverValue } from '@/api/final-results';
import { dynamicError, ExemplarErrorCode, failMissingParameter, runReportingErrors } from '@/errors';
import { runInstruction } from '@/instructions/instruction';
import { createFrame, requireSynchronous } from '@/runtime/core';
import { useAccumulators } from '@/runtime/indexes/accumulators';
import { componentId } from '@/runtime/names';
import type { Output } from '@/runtime/output/output';
import {
  applyOutputChanges,
  type FinalResult,
  type OutputFormat,
  usesSequenceOutput,
} from '@/runtime/output/output-format';
import { resultURIOf } from '@/runtime/output/principal-result';
import type { Mode } from '@/runtime/templates/modes';
import { Arguments } from '@/runtime/templates/rules';
import { FINAL_OUTPUT, TemplateCall } from '@/runtime/templates/template-call';
import { LazyParameterValue } from '@/runtime/templates/template-parameters';
import { applyTemplates } from '@/runtime/templates/templates';
import { Transform } from '@/runtime/transform/transform';
import { splitExpandedKey, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import { listenerOf } from './console-listener.ts';
import {
  deliverSecondaryResults,
  type Destination,
  type PrincipalFormat,
  toDocument,
  toResult,
  toSequence,
  toStreamWriter,
  toText,
} from './destinations.ts';
import { checkItems, checkSource, checkStart, type RunStart, selectionOf } from './input-checks.ts';
import { describeProblems, toExpandedKeyMap, warnIgnoredParameters } from './option-names.ts';
import { outputChangesOf } from './serialization-options.ts';
import {
  rejectUnsupportedOptions,
  type RunOptions,
  type TemplateRunOptions,
  type TransformOptions,
  type WriterTransformOptions,
} from './transform-options.ts';

/** The resources of a run with the documents of the nodes it is given among the documents, so that reading their URIs gives them. */
function withSources(
  resources: ResourceOptions | undefined,
  items: readonly (XdmItem | undefined)[]
): ResourceOptions | undefined {
  let documents: Map<string, XdmNode> | undefined;
  for (const item of items) {
    const document = item !== undefined && isNode(item) ? item.root : undefined;
    const uri = document?.documentURI ?? null;
    // The documents the resources give, and the first node's, come before any other of the same URI.
    if (uri === null || (documents ?? resources?.documents)?.has(uri) === true) continue;
    documents ??= new Map(resources?.documents);
    documents.set(uri, document as XdmNode);
  }
  return documents === undefined ? resources : { ...resources, documents };
}

/** How `fn:transform` delivers a result: as a document, serialized, or as the items constructed. */
export type DeliveryFormat = 'document' | 'serialized' | 'raw';

/** How a run `fn:transform` asks for starts: from a source, as its options say, or by calling a function. */
export type Invocation =
  | { readonly source: XdmNode | undefined }
  | { readonly function: string; readonly args: readonly XdmValue[] };

/** The results `fn:transform` gives, by key: the principal result's, then each secondary result's URI. */
export type DeliveredResults = readonly (readonly [key: string, value: XdmValue])[];

/** Whether a result has nothing written to it: no items, or one document with no children. */
function isEmptyResult(value: XdmValue): boolean {
  const first = value.at(0);
  if (first === undefined) return true;
  return value.length === 1 && isNode(first) && first.kind === NodeKind.DOCUMENT && first.children().length === 0;
}

/** How long the asynchronous methods work before they yield, in milliseconds, unless told otherwise. */
const DEFAULT_YIELD_INTERVAL = 50;

/** The expanded key of the template a transform starts at when it is given no source. */
const INITIAL_TEMPLATE_KEY = `Q{${XSLT_NAMESPACE}}initial-template`;
/** The name of the initial template as errors give it. */
const INITIAL_TEMPLATE_NAME = 'xsl:initial-template';

/**
 * A compiled stylesheet, which runs any number of times, each run on its own.
 *
 * @example
 * const executable = new XsltCompiler().compile(stylesheet);
 * executable.transform(source); // the principal result, serialized as xsl:output asks
 * executable.transformToDocument(source, { parameters: { size: 10 } }); // the result tree
 */
export class XsltExecutable {
  readonly #stylesheet: CompiledStylesheet;
  /** The output definition of the principal result. */
  readonly #outputFormat: OutputFormat | undefined;

  private constructor(stylesheet: CompiledStylesheet, output: OutputFormat | undefined) {
    this.#stylesheet = stylesheet;
    this.#outputFormat = output;
  }

  /** An executable of a stylesheet as compiled. @internal */
  static create(stylesheet: CompiledStylesheet): XsltExecutable {
    return new XsltExecutable(stylesheet, stylesheet.outputFormat);
  }

  /**
   * The executable with its principal output definition changed: a parameter given undefined takes its
   * default, and the character map is mapped after those of the character maps it names.
   * @internal
   */
  withOutput(changes: OutputFormat | undefined): XsltExecutable {
    return new XsltExecutable(this.#stylesheet, applyOutputChanges(this.#outputFormat, changes));
  }

  /**
   * The external functions a run is given, by expanded key. One exception names every declared function
   * without a body not given, every one given but not declared, and every value that is not a function.
   */
  #bindExternals(options: TransformOptions): ReadonlyMap<string, (...args: unknown[]) => unknown> {
    const declared = this.#stylesheet.externals;
    const implementations = toExpandedKeyMap(options.externalFunctions);
    const missing = [...declared]
      .filter(([key, { hasBody }]) => !hasBody && !implementations.has(key))
      .map(([key]) => key);
    const undeclared = [...implementations.keys()].filter((key) => !declared.has(key));
    const notFunctions = [...implementations].filter(([, value]) => typeof value !== 'function').map(([key]) => key);
    const problems = describeProblems('External functions', {
      'no implementation was given for': missing,
      'the stylesheet declares no external function': undeclared,
      'not a function:': notFunctions,
    });
    if (problems !== undefined) dynamicError(ExemplarErrorCode.EXTERNAL_FUNCTIONS_NOT_BOUND, problems);
    return implementations as Map<string, (...args: unknown[]) => unknown>;
  }

  /** The values a run is given for stylesheet parameters, by expanded key; XTDE0050 for a required one it is not given. */
  #bindParameters(options: TransformOptions): Map<string, unknown> {
    const parameters = toExpandedKeyMap(options.parameters);
    const listener = listenerOf(options);
    if (parameters.size > 0 && listener.warning !== undefined)
      warnIgnoredParameters(listener, [...parameters.keys()], this.#stylesheet.isStaticByKey);
    for (const global of this.#stylesheet.globals) {
      if (global.isRequired && !global.isStatic && !global.isReplaced && !parameters.has(global.name))
        failMissingParameter(global.name);
    }
    return parameters;
  }

  /** A new run, async or not, given a source and the items templates are first applied to, when there are any. */
  #createTransform(
    options: TransformOptions,
    source: XdmNode | undefined,
    selection: XdmValue | undefined,
    isAsync: boolean
  ): Transform {
    // The items whose documents the run can read by their URIs.
    const inputItems = [source, ...itemsOf(selection ?? EMPTY_SEQUENCE), options.globalContextItem];
    checkSource(source);
    checkItems(inputItems);
    const stylesheet = this.#stylesheet;
    const parameters = this.#bindParameters(options);
    const mode = this.#initialModeOf(options.initialMode);
    const resources = withSources(options.resources, inputItems);
    return new Transform({
      baseOutputURI: options.baseOutputURI,
      tracksOutputState: stylesheet.requirements.tracksOutputState,
      spaceRules: stylesheet.spaceRules,
      globals: stylesheet.globals,
      parameters,
      converters: stylesheet.converters,
      globalContextItem: this.#globalContextItemOf(options, source?.root),
      mode,
      unnamedMode: stylesheet.unnamedMode,
      resources: new ResourcePool(resources, isAsync),
      externalFunctions: this.#bindExternals(options),
      isAsync,
      yieldInterval: isAsync ? (options.yieldInterval ?? DEFAULT_YIELD_INTERVAL) : 0,
      listener: listenerOf(options),
      temporal: options.temporal,
    });
  }

  /**
   * Runs the stylesheet into a destination, and gives what the destination makes of the finished run; a promise of
   * it for a run that waits, and a PromiseNotAwaitedError for one that does not but meets a promise. `start` is the options unless
   * a method sets where the run starts itself.
   */
  #execute<Result>(
    givenSource: XdmNode | null | undefined,
    destination: () => Destination<Result>,
    options: TransformOptions,
    isAsync: boolean,
    start: RunStart = options
  ): Result | Promise<Result> {
    return runReportingErrors(listenerOf(options), () => {
      const source = givenSource ?? undefined;
      const { initialMatchSelection, initialTemplate } = start;
      checkStart(start);
      const matchSelection = initialMatchSelection && selectionOf(initialMatchSelection);
      const transform = this.#createTransform(options, source, matchSelection, isAsync);
      const { out, outputURI, close } = destination()(transform);
      out.mayYield = isAsync;
      const initialSelection = matchSelection ?? (source && new SingletonSequence(source));
      const selection =
        initialTemplate === undefined ? initialSelection && transform.strippedSelection(initialSelection) : undefined;
      // The trees templates are applied to have the accumulators the initial mode lists, before anything reads them.
      if (selection !== undefined) useAccumulators(transform, selection, transform.settings.mode.accumulators);
      // A run that waits first fetches what patterns, keys and accumulators read.
      const pending = after(this.#prefetch(transform), () =>
        this.#begin(source, selection, initialTemplate, options, transform, out, outputURI)
      );
      /** Closes the principal result, then gives the secondary results to their handler. */
      const finish = (): Awaitable<Result> => {
        const result = close();
        return after(deliverSecondaryResults(transform, options.resultDocumentHandler), () => result);
      };
      return after(isAsync ? pending : requireSynchronous(pending), finish);
    });
  }

  /** Fetches the resources and evaluates the global variables that code which cannot wait reads, for a run that waits; undefined when there are none. */
  #prefetch(transform: Transform): Awaitable<void> {
    if (!transform.settings.isAsync) return undefined;
    const { resourcesReadSynchronously, globalIndexesReadSynchronously } = this.#stylesheet.requirements;
    return after(transform.resources.prefetch([...resourcesReadSynchronously]), () =>
      transform.prefetchGlobals([...globalIndexesReadSynchronously])
    );
  }

  /** Starts a run that has what it needs: templates applied to its selection, or a named template called with a focus. */
  #begin(
    source: XdmNode | undefined,
    selection: XdmValue | undefined,
    templateName: string | undefined,
    options: TransformOptions,
    transform: Transform,
    out: Output,
    outputURI: string | undefined
  ): Awaitable<void> {
    const mode = transform.settings.mode;
    const { templateParameters, tunnelParameters } = options;
    const tunnel = tunnelParameters === undefined ? undefined : this.#toArguments(tunnelParameters);
    const args = this.#toArguments(templateParameters, tunnel);
    const call = new TemplateCall(transform, mode, args, FINAL_OUTPUT, outputURI);
    if (selection !== undefined) return applyTemplates(selection, mode, call, out, args);
    if (templateName === undefined && options.initialMode !== undefined)
      return dynamicError(
        'XTDE0044',
        'An initial mode needs a source or an initialMatchSelection to apply templates to'
      );
    const key = templateName === undefined ? INITIAL_TEMPLATE_KEY : toExpandedKey(templateName);
    const template = this.#stylesheet.templates.get(key);
    // XTDE0040 names the template as given.
    const name = key === INITIAL_TEMPLATE_KEY ? INITIAL_TEMPLATE_NAME : templateName;
    if (template === undefined) {
      const missing =
        templateName === undefined
          ? `source to apply templates to, and no template named ${name} to start at`
          : `template named ${name}`;
      return dynamicError('XTDE0040', `There is no ${missing}`);
    }
    if (!this.#isEntryPoint('template', key))
      return dynamicError('XTDE0040', `The template ${name} is not public, and a run cannot start with it`);
    // A source given to a template run is its context item; else it has the global context item (XSLT §2.3.4).
    const focus = source === undefined ? transform.globalContextItem : transform.strippedItem(source);
    return runInstruction(template.body, call.context(focus, 1, 1, createFrame(template.frameSize)), out);
  }

  /**
   * The mode a run starts in: the default mode unless one is given, `#unnamed` and `#default` as they say; XTDE0045 for
   * a mode the stylesheet lacks or a run cannot start in. The unnamed and default modes are always open (XSLT §2.3.3).
   */
  #initialModeOf(initialMode: string | undefined): Mode {
    const stylesheet = this.#stylesheet;
    if (initialMode === undefined || initialMode === '#default') return stylesheet.defaultMode;
    if (initialMode === '#unnamed') return stylesheet.unnamedMode;
    const key = toExpandedKey(initialMode);
    const mode = stylesheet.modes.get(key);
    if (mode === undefined) return dynamicError('XTDE0045', `The stylesheet has no mode ${initialMode}`);
    if (mode === stylesheet.defaultMode || this.#isEntryPoint('mode', key)) return mode;
    const message = stylesheet.visibilities.has(componentId('mode', key))
      ? `The mode ${initialMode} is private`
      : `No xsl:mode declares the mode ${initialMode}, and no template rule is in it`;
    return dynamicError('XTDE0045', message);
  }

  /** Whether a run can start with a component: one public or final, or a mode no xsl:mode declares that template rules are in. */
  #isEntryPoint(kind: string, key: string, arity?: number): boolean {
    const visibility = this.#stylesheet.visibilities.get(componentId(kind, key, arity));
    if (kind === 'mode' && visibility === undefined)
      return !this.#stylesheet.requiresDeclaredModes && this.#stylesheet.modes.get(key)?.router.hasRules === true;
    return visibility === 'public' || visibility === 'final';
  }

  /**
   * Values given by name as the parameters a caller passes, with tunnel parameters; a name no parameter of the stylesheet
   * has reaches none. Each is converted to the type of the parameter that takes it once that is known.
   */
  #toArguments(values: Readonly<Record<string, unknown>> = {}, tunnel?: Arguments): Arguments {
    const ids: number[] = [];
    const lazyValues: LazyParameterValue[] = [];
    for (const [key, value] of toExpandedKeyMap(values)) {
      const id = this.#stylesheet.parameterIds.get(key);
      if (id === undefined) continue;
      ids.push(id);
      lazyValues.push(new LazyParameterValue(value, this.#stylesheet.converters));
    }
    return new Arguments(ids, lazyValues, tunnel);
  }

  /** The item global variables are evaluated with: the one the options give, or the root of the run's source. */
  #globalContextItemOf(options: TransformOptions, sourceRoot: XdmNode | undefined): XdmItem | undefined {
    const { use, type } = this.#stylesheet.globalContextItem;
    if (use === 'absent') return undefined;
    const item = options.globalContextItem ?? sourceRoot;
    if (item === undefined && use === 'required')
      dynamicError('XTDE3086', 'The stylesheet needs a global context item');
    if (item !== undefined && type?.matches(new SingletonSequence(item)) === false)
      dynamicError('XTTE0590', `The global context item must be ${type.text}`);
    return item;
  }

  /**
   * How a run writes its principal result: by the output definition with the run's serialization options,
   * kept as a sequence when an `xsl:result-document` may give it its format, or its format builds no tree.
   */
  #principalFormatOf({ serialization, baseOutputURI }: TransformOptions): PrincipalFormat {
    const changes = serialization === undefined ? undefined : outputChangesOf(serialization);
    const output = applyOutputChanges(this.#outputFormat, changes);
    const needsSequenceOutput =
      this.#stylesheet.requirements.mayWritePrincipalResult ||
      this.#writesPrincipalResult(baseOutputURI) ||
      usesSequenceOutput(output);
    return { output, usesSequenceOutput: needsSequenceOutput, changes };
  }

  /** Whether an `xsl:result-document` writes the principal result, by an href it gives as a constant. */
  #writesPrincipalResult(baseOutputURI: string | undefined): boolean {
    const { resultHrefs } = this.#stylesheet.requirements;
    return [...resultHrefs].some((href) => resultURIOf(href, baseOutputURI) === undefined);
  }

  /** Where a run writes its principal result when that is a stream writer. */
  #writerDestination(writer: StreamWriter, { baseOutputURI }: WriterTransformOptions): Destination<void> {
    return toStreamWriter(writer, this.#writesPrincipalResult(baseOutputURI));
  }

  /** Applies templates to a source node and gives the principal result as a document; with null or no source, starts at a template. */
  transformToDocument(source?: XdmNode | null, options: TransformOptions = {}): XdmNode {
    return this.#execute(source, () => toDocument(this.#principalFormatOf(options)), options, SYNCHRONOUS) as XdmNode;
  }

  /** `transformToDocument`, waiting for the promises external functions and resolvers give. */
  async transformToDocumentAsync(source?: XdmNode | null, options: TransformOptions = {}): Promise<XdmNode> {
    return this.#execute(source, () => toDocument(this.#principalFormatOf(options)), options, ASYNC);
  }

  /**
   * Applies templates to a source node and writes the principal result to a stream writer as it
   * is constructed, with no result tree. The caller starts and ends the writer's document.
   */
  transformToWriter(writer: StreamWriter, source?: XdmNode | null, options: WriterTransformOptions = {}): void {
    rejectUnsupportedOptions('transformToWriter', options);
    this.#execute(source, () => this.#writerDestination(writer, options), options, SYNCHRONOUS) as void;
  }

  /** `transformToWriter`, waiting for the promises external functions and resolvers give. */
  async transformToWriterAsync(
    writer: StreamWriter,
    source?: XdmNode | null,
    options: WriterTransformOptions = {}
  ): Promise<void> {
    rejectUnsupportedOptions('transformToWriter', options);
    await this.#execute(source, () => this.#writerDestination(writer, options), options, ASYNC);
  }

  /** Applies templates to a source node and gives the principal result serialized, as `xsl:output` asks. */
  transform(source?: XdmNode | null, options: TransformOptions = {}): string {
    return this.#execute(source, () => toText(this.#principalFormatOf(options)), options, SYNCHRONOUS) as string;
  }

  /** `transform`, waiting for the promises external functions and resolvers give. */
  async transformAsync(source?: XdmNode | null, options: TransformOptions = {}): Promise<string> {
    return this.#execute(source, () => toText(this.#principalFormatOf(options)), options, ASYNC);
  }

  /** Applies templates to items and gives what the templates construct, as a sequence. */
  applyTemplates(selection: Iterable<XdmItem>, options: TemplateRunOptions = {}): XdmValue {
    rejectUnsupportedOptions('applyTemplates', options);
    const start = { initialMatchSelection: selectionOf(selection) };
    return this.#execute(undefined, () => toSequence, options, SYNCHRONOUS, start) as XdmValue;
  }

  /** `applyTemplates`, waiting for the promises external functions and resolvers give. */
  async applyTemplatesAsync(selection: Iterable<XdmItem>, options: TemplateRunOptions = {}): Promise<XdmValue> {
    rejectUnsupportedOptions('applyTemplates', options);
    const start = { initialMatchSelection: selectionOf(selection) };
    return this.#execute(undefined, () => toSequence, options, ASYNC, start);
  }

  /** Calls a named template, `xsl:initial-template` by default, and gives what it constructs, as a sequence. */
  callTemplate(name: string = INITIAL_TEMPLATE_KEY, options: TemplateRunOptions = {}): XdmValue {
    rejectUnsupportedOptions('callTemplate', options);
    return this.#execute(undefined, () => toSequence, options, SYNCHRONOUS, { initialTemplate: name }) as XdmValue;
  }

  /** `callTemplate`, waiting for the promises external functions and resolvers give. */
  async callTemplateAsync(name: string = INITIAL_TEMPLATE_KEY, options: TemplateRunOptions = {}): Promise<XdmValue> {
    rejectUnsupportedOptions('callTemplate', options);
    return this.#execute(undefined, () => toSequence, options, ASYNC, { initialTemplate: name });
  }

  /**
   * Calls a function of the stylesheet, by name, and gives its result, which `itemsToJS` converts to JavaScript. Its
   * arguments are XDM values, or JavaScript values, converted to the types of the function's parameters. XTDE0041 when
   * the stylesheet has no such function of that many arguments.
   */
  callFunction(name: string, args: readonly unknown[] = [], options: RunOptions = {}): XdmValue {
    rejectUnsupportedOptions('callFunction', options);
    return this.#callFunction(name, args, options, SYNCHRONOUS, (value) => value) as XdmValue;
  }

  /** `callFunction`, waiting for the promises external functions and resolvers give. */
  async callFunctionAsync(name: string, args: readonly unknown[] = [], options: RunOptions = {}): Promise<XdmValue> {
    rejectUnsupportedOptions('callFunction', options);
    return this.#callFunction(name, args, options, ASYNC, (value) => value);
  }

  /**
   * Runs as `fn:transform` asks and gives its results by key, each delivered as asked, by default a document
   * unless its output definition builds no tree; a promise of them for a run that waits.
   * @internal
   */
  deliver(
    invocation: Invocation,
    deliveryFormat: DeliveryFormat | undefined,
    options: TransformOptions,
    isAsync: boolean
  ): Awaitable<DeliveredResults> {
    const principalKey = options.baseOutputURI ?? 'output';
    if ('function' in invocation) {
      const finishCall = (value: XdmValue, transform: Transform): DeliveredResults => [
        [principalKey, deliverValue({ uri: '', value, format: this.#outputFormat }, transform, deliveryFormat)],
      ];
      return this.#callFunction(invocation.function, invocation.args, options, isAsync, finishCall);
    }
    const finish = (principal: FinalResult, transform: Transform): DeliveredResults => {
      const secondary = [...transform.resultDocuments.values()].map(
        (result) => [result.uri, deliverValue(result, transform, deliveryFormat)] as const
      );
      // Given to the caller here, so none is left for a handler.
      transform.resultDocuments.clear();
      // A run that wrote only secondary results has no principal result.
      if (secondary.length > 0 && isEmptyResult(principal.value)) return secondary;
      return [[principalKey, deliverValue(principal, transform, deliveryFormat)], ...secondary];
    };
    const destination = (): Destination<DeliveredResults> =>
      toResult(this.#principalFormatOf(options), finish, deliveryFormat);
    return this.#execute(invocation.source, destination, options, isAsync);
  }

  /** `callFunction`, giving what `finish` makes of the result; a promise of it for a run that waits. */
  #callFunction<Result>(
    name: string,
    args: readonly unknown[],
    options: TransformOptions,
    isAsync: boolean,
    finish: (value: XdmValue, transform: Transform) => Result
  ): Awaitable<Result> {
    return runReportingErrors(listenerOf(options), () => {
      const key = toExpandedKey(name);
      const { namespaceURI, localName } = splitExpandedKey(key) as ExpandedName;
      // A stylesheet function is in a namespace.
      const definition =
        namespaceURI === '' ? undefined : this.#stylesheet.boundFunctions.find(namespaceURI, localName, args.length);
      if (definition === undefined)
        return dynamicError('XTDE0041', `The stylesheet has no function ${name} of ${args.length} arguments`);
      if (!this.#isEntryPoint('function', key, args.length))
        return dynamicError('XTDE0041', `The function ${name} is not public, and a run cannot start with it`);
      // A function call has no source, and applies no templates.
      const transform = this.#createTransform(options, undefined, undefined, isAsync);
      const values = args.map((arg, index) =>
        valueFromJS(
          arg,
          definition.parameterTypes[index],
          () => `Argument ${index + 1} of ${name}`,
          this.#stylesheet.converters
        )
      );
      const call = (): Awaitable<Result> => {
        // A function writes no final result, wherever it is called from; called from outside, it is in no expression.
        const implementation = definition.implementationForCall(this.#stylesheet.evaluationContext, undefined);
        const result = implementation(values, transform.functionCall.context(undefined, 0, 0, []));
        return after(isAsync ? result : requireSynchronous(result), (value) => finish(value, transform));
      };
      return after(this.#prefetch(transform), call);
    });
  }
}
