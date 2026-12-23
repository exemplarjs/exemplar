import {
  EMPTY_SEQUENCE,
  type ExpandedName,
  XdmAtomicValue,
  type XdmArray,
  type XdmFunction,
  XdmMap,
  type XdmNode,
  type XdmValue,
} from '@exemplarjs/xdm';
import { SingletonSequence } from '@exemplarjs/xdm/internal';
import { QName, type Source } from '@exemplarjs/xml';
import { byCodePoint, LruCache, resolveURI, splitWhitespace } from '@exemplarjs/xml/internal';
import {
  after,
  asynchronous,
  type Awaitable,
  booleanOption,
  type CallContext,
  callFunction,
  definePreparedFunction,
  dynamicError,
  expandedKey,
  type FunctionDefinition,
  mapIndexes,
  optionValue,
  parametersOfMap,
  type SequenceTypeMatcher,
  sequenceTypeOf,
  SequenceTypes,
  serializationParameters,
  serialized,
  stringResult,
  type EvaluationContext,
} from '@exemplarjs/xpath/internal';
import type { TransformListener } from '@/api/transform-listener';
import type { TransformOptions } from '@/api/transform-options';
import type { XsltCompilerOptions } from '@/api/xslt-compiler';
import type { DeliveredResults, DeliveryFormat, Invocation, XsltExecutable } from '@/api/xslt-executable';
import { callListener, ExemplarErrorCode, type XsltException } from '@/errors';
import { valuesKeyOf } from '@/runtime/core';
import type { OutputFormat } from '@/runtime/output/output-format';
import { TemplateCall } from '@/runtime/templates/template-call';
import { splitExpandedKey, XSLT_NAMESPACE } from '@/stylesheet/syntax';
import { SYSTEM_PROPERTIES } from './xslt-functions.ts';

/** A package `fn:transform` names, of the newest version its range allows; any version without one. */
export interface NamedPackage {
  readonly packageName: string;
  readonly packageVersion: string | undefined;
}

/** Whether what `fn:transform` is given is a package it names. */
export function isNamedPackage(reference: Source | NamedPackage): reference is NamedPackage {
  return typeof reference === 'object' && 'packageName' in reference;
}

/** Compiles the stylesheet or package `fn:transform` is given, waiting for what it reads when `isAsync`. */
export type TransformCompiler = (
  stylesheet: Source | NamedPackage,
  options: XsltCompilerOptions,
  isAsync: boolean
) => Awaitable<XsltExecutable>;

/** The options of `fn:transform` by the type each must have (F&O 3.1 §16.3.2); maps keyed by QName are checked as they are read. */
const OPTIONS_BY_TYPE: Readonly<Record<string, string>> = {
  'xs:string':
    'stylesheet-location stylesheet-text stylesheet-base-uri package-name package-version package-location package-text delivery-format base-output-uri',
  'node()': 'stylesheet-node package-node source-node',
  'item()*': 'initial-match-selection',
  'xs:QName': 'initial-mode initial-template initial-function',
  'array(*)': 'function-params',
  'map(*)':
    'template-params tunnel-params stylesheet-params static-params serialization-params requested-properties vendor-options',
  'item()': 'global-context-item',
  'function(xs:string, item()*) as item()*': 'post-process',
  'xs:decimal': 'xslt-version',
  'xs:boolean': 'enable-assertions enable-messages enable-trace cache',
};

/** The key an evaluation keeps the stylesheets its calls compile under. */
const STYLESHEET_CACHE = Symbol('compiled stylesheets');

/** How many compiled stylesheets an evaluation keeps, dropping the least recently used. */
const STYLESHEET_CACHE_CAPACITY = 16;

/** The options that give the stylesheet or package, of which a call gives exactly one. */
const STYLESHEET_OPTIONS = splitWhitespace(
  'stylesheet-location stylesheet-node stylesheet-text package-name package-location package-node package-text'
);

/** The ways a result can be delivered. */
const DELIVERY_FORMATS: ReadonlySet<string> = new Set<DeliveryFormat>(['document', 'serialized', 'raw']);

/** Whether text names a way a result can be delivered. */
function isDeliveryFormat(text: string): text is DeliveryFormat {
  return DELIVERY_FORMATS.has(text);
}

/** The highest version of XSLT the processor runs. */
const XSLT_VERSION = Number(SYSTEM_PROPERTIES.version);

/** The type of each option, by name. */
const OPTION_TYPES: ReadonlyMap<string, SequenceTypeMatcher> = new Map(
  Object.entries(OPTIONS_BY_TYPE).flatMap(([text, names]) => {
    const type = sequenceTypeOf(text);
    return splitWhitespace(names).map((name) => [name, type] as const);
  })
);

/** An option's value converted to its type, or undefined when the call does not give it; XPTY0004 when it cannot be converted. */
function option(options: XdmMap, name: string): XdmValue | undefined {
  return optionValue(options, name, OPTION_TYPES.get(name) as SequenceTypeMatcher);
}

/** The options whose maps are keyed by QName. */
// oxfmt-ignore
const QNAME_KEYED_OPTIONS: ReadonlySet<string> = new Set(['template-params', 'tunnel-params', 'stylesheet-params',
  'static-params', 'requested-properties', 'vendor-options']);

/** Checks every option the call gives, used or not (F&O §1.5): XPTY0004 for a value of the wrong type, FOXT0002 for a key that is no QName. */
function checkOptions(options: XdmMap): void {
  for (const [{ value: name }] of options.entries()) {
    if (typeof name !== 'string' || !OPTION_TYPES.has(name)) continue;
    if (QNAME_KEYED_OPTIONS.has(name)) namedValuesOption(options, name);
    else option(options, name);
  }
}

/** Raises FOXT0002, for options that cannot be used together or a value an option cannot have. */
function failInvalidOptions(message: string): never {
  return dynamicError('FOXT0002', message);
}

/** A URI option made absolute against the static base URI, or undefined when it is not given; FOXT0002 when it cannot be. */
function uriOption(options: XdmMap, name: string, baseURI: string | undefined): string | undefined {
  const value = textOption(options, name);
  if (value === undefined) return undefined;
  return (
    resolveURI(value, baseURI) ??
    failInvalidOptions(`The ${name} ${value} is not an absolute URI, and there is no base URI`)
  );
}

/** The text of a string option, or undefined. */
function textOption(options: XdmMap, name: string): string | undefined {
  const value = option(options, name);
  return value === undefined ? undefined : String((value.at(0) as XdmAtomicValue).value);
}

/** A QName option as an expanded key, or undefined. */
function nameOption(options: XdmMap, name: string): string | undefined {
  const value = option(options, name);
  return value === undefined ? undefined : expandedKey((value.at(0) as XdmAtomicValue).value as QName);
}

/** A map keyed by QNames as values by expanded key; FOXT0002 for a key that is no QName. */
function namedValuesOption(options: XdmMap, name: string): Record<string, XdmValue> | undefined {
  const value = option(options, name);
  if (value === undefined) return undefined;
  const values: Record<string, XdmValue> = {};
  for (const [key, entry] of (value.at(0) as XdmMap).entries()) {
    if (!(key.value instanceof QName)) return failInvalidOptions(`The keys of ${name} must be QNames`);
    values[expandedKey(key.value)] = entry;
  }
  return values;
}

/** A requested property's value as `system-property` gives it as text. */
function propertyText({ value }: XdmAtomicValue): string {
  if (typeof value === 'boolean') return value ? 'yes' : 'no';
  if (value instanceof QName) return value.namespaceURI === '' ? value.localName : expandedKey(value);
  return String(value);
}

/** The serialization parameters the call gives the principal result, by name; undefined for none. */
function readOutputChanges(options: XdmMap): OutputFormat | undefined {
  const value = option(options, 'serialization-params');
  if (value === undefined) return undefined;
  // Each parameter given is read as fn:serialize reads it: XPTY0004 for a value of the wrong type.
  const changes = parametersOfMap(withStringKeys(value.at(0) as XdmMap));
  // An empty sequence for the character maps leaves the stylesheet's in place.
  if (changes.get('use-character-maps') === undefined) changes.delete('use-character-maps');
  return changes;
}

/** A parameters map keyed by strings, as fn:serialize takes one: a QName in no namespace by its local name; one in a namespace is another serializer's. */
function withStringKeys(parameters: XdmMap): XdmMap {
  return XdmMap.of(
    [...parameters.entries()].flatMap(([key, entry]): [XdmAtomicValue, XdmValue][] => {
      if (!(key.value instanceof QName)) return [[key, entry]];
      return key.value.namespaceURI === '' ? [[XdmAtomicValue.string(key.value.localName), entry]] : [];
    })
  );
}

/** FOXT0001 when a requested property is not the processor's own, as `system-property` reports it. */
function checkRequestedProperties(options: XdmMap): void {
  for (const [name, value] of Object.entries(namedValuesOption(options, 'requested-properties') ?? {})) {
    // The option's type is map(xs:QName, xs:anyAtomicType), and a map is matched without converting its values.
    if (!SequenceTypes.ONE_ATOMIC.matches(value))
      dynamicError('XPTY0004', `The requested property ${name} must be one atomic value`);
    const { namespaceURI, localName: local } = splitExpandedKey(name) as ExpandedName;
    if (namespaceURI !== XSLT_NAMESPACE || local === 'version') continue;
    const requested = propertyText(value.at(0) as XdmAtomicValue);
    const processorValue = Object.hasOwn(SYSTEM_PROPERTIES, local) ? SYSTEM_PROPERTIES[local] : '';
    if (requested !== processorValue) dynamicError('FOXT0001', `No XSLT processor has ${local} ${requested}`);
  }
}

/** Options with those left undefined taken away, as optional properties must be. */
function withoutUndefined<Options>(options: { readonly [Key in keyof Options]: Options[Key] | undefined }): Options {
  return Object.fromEntries(Object.entries(options).filter(([, value]) => value !== undefined)) as Options;
}

/** The stylesheet or package a call gives: its text, node, location or package name, and the base URI it gives it. */
interface StylesheetReference {
  readonly text: string | undefined;
  readonly node: XdmNode | undefined;
  readonly location: string | undefined;
  readonly namedPackage: NamedPackage | undefined;
  readonly baseURI: string | undefined;
}

/** The stylesheet or package a call gives; FOXT0002 when it gives none or several. */
function readStylesheetReference(options: XdmMap, baseURI: string | undefined): StylesheetReference {
  const presentOptions = STYLESHEET_OPTIONS.filter((name) => options.get(XdmAtomicValue.string(name)) !== undefined);
  if (presentOptions.length !== 1)
    return failInvalidOptions(`fn:transform needs exactly one of ${STYLESHEET_OPTIONS.join(', ')}`);
  const packageName = textOption(options, 'package-name');
  const packageVersion = textOption(options, 'package-version');
  return {
    text: textOption(options, 'stylesheet-text') ?? textOption(options, 'package-text'),
    node: (option(options, 'stylesheet-node') ?? option(options, 'package-node'))?.at(0) as XdmNode | undefined,
    location: uriOption(options, 'stylesheet-location', baseURI) ?? uriOption(options, 'package-location', baseURI),
    namedPackage: packageName === undefined ? undefined : { packageName, packageVersion },
    baseURI: uriOption(options, 'stylesheet-base-uri', baseURI),
  };
}

/** A given stylesheet as a source to compile, or the package it names; FOXT0002 for a location nothing can be read from. */
function sourceOf(reference: StylesheetReference, context: CallContext): Awaitable<Source | NamedPackage> {
  if (reference.namedPackage !== undefined) return reference.namedPackage;
  // Text has no base URI but the one the call gives it.
  const text =
    reference.text ??
    (reference.node && serialized(new SingletonSequence(reference.node), serializationParameters(undefined)));
  if (text !== undefined) {
    const systemId = reference.baseURI ?? reference.node?.baseURI ?? undefined;
    return systemId === undefined ? { text } : { text, systemId };
  }
  const uri = reference.location as string;
  return after(context.environment.resources.source(uri), (found) =>
    found === undefined
      ? failInvalidOptions(`The stylesheet at ${uri} cannot be read`)
      : { ...found, systemId: found.systemId ?? uri }
  );
}

/**
 * How the run starts and what it is given, from the options: the source's root is the global context item, which an
 * initial template has as its context item; FOXT0002 for options that cannot go together.
 */
function readTransformOptions(
  options: XdmMap,
  context: CallContext,
  baseURI: string | undefined
): [Invocation, TransformOptions] {
  const source = option(options, 'source-node')?.at(0) as XdmNode | undefined;
  const selection = option(options, 'initial-match-selection');
  if (source !== undefined && selection !== undefined)
    failInvalidOptions('fn:transform takes a source-node or an initial-match-selection, not both');
  const { currentDateTime, implicitTimezone, resources } = context.environment;
  const initialTemplate = nameOption(options, 'initial-template');
  const hasInitialTemplate = initialTemplate !== undefined;
  const transformOptions = withoutUndefined<TransformOptions>({
    parameters: namedValuesOption(options, 'stylesheet-params'),
    initialTemplate,
    initialMode: nameOption(options, 'initial-mode'),
    templateParameters: namedValuesOption(options, 'template-params'),
    tunnelParameters: namedValuesOption(options, 'tunnel-params'),
    initialMatchSelection: hasInitialTemplate ? undefined : selection,
    // Every run the source-node is given to has its root as global context item, a function call too.
    globalContextItem: option(options, 'global-context-item')?.at(0) ?? source?.root,
    resources: resources.options,
    // The run is part of the caller's evaluation, so it has its date and time.
    temporal: { currentDateTime, implicitTimezone },
    baseOutputURI: uriOption(options, 'base-output-uri', baseURI),
    listener: createNestedListener(options, context),
  });
  if (hasInitialTemplate && transformOptions.initialMode !== undefined)
    failInvalidOptions('fn:transform takes an initial-template or an initial-mode, not both');
  const initialFunction = nameOption(options, 'initial-function');
  if (initialFunction === undefined) return [{ source: hasInitialTemplate ? undefined : source }, transformOptions];
  const functionParams = option(options, 'function-params')?.at(0) as XdmArray | undefined;
  if (functionParams === undefined) return failInvalidOptions('An initial-function needs its function-params');
  return [{ function: initialFunction, args: functionParams.members }, transformOptions];
}

/**
 * The key a call's compiled stylesheet is kept under, from the stylesheet, whether assertions run and the static
 * parameters by name; undefined when it is compiled afresh, with `cache` false or a static parameter no key can hold.
 */
function compileCacheKey(
  options: XdmMap,
  reference: StylesheetReference,
  enableAssertions: boolean,
  staticParameters: Readonly<Record<string, XdmValue>> = {}
): string | undefined {
  if (!booleanOption(options, 'cache', true)) return undefined;
  const names = Object.keys(staticParameters).toSorted(byCodePoint);
  const values = valuesKeyOf(names.map((name) => staticParameters[name] as XdmValue));
  if (values === undefined) return undefined;
  const { node } = reference;
  return JSON.stringify({ ...reference, node: node?.generateId(), enableAssertions, names, values });
}

/** The static parameters a call gives, by expanded key; undefined when it gives none, or an empty map. */
function staticParametersOption(options: XdmMap): Record<string, XdmValue> | undefined {
  const parameters = namedValuesOption(options, 'static-params');
  return parameters === undefined || Object.keys(parameters).length === 0 ? undefined : parameters;
}

/**
 * What a run `fn:transform` starts tells the caller's listener: its messages and traces, unless `enable-messages` or
 * `enable-trace` is false, and its warnings, each once in the caller's run.
 */
function createNestedListener(options: XdmMap, context: CallContext): TransformListener {
  const { environment } = context;
  const trace: TransformListener['trace'] = booleanOption(options, 'enable-trace', true)
    ? (message) => environment.trace(message)
    : undefined;
  if (!(environment instanceof TemplateCall)) return withoutUndefined<TransformListener>({ trace });
  const { transform } = environment;
  const { listener } = transform.settings;
  // A stylesheet may pass another parameters it does not declare, so that is no news to the caller.
  const passOnWarning = (warning: XsltException): void => {
    if (warning.code !== ExemplarErrorCode.PARAMETERS_NOT_DECLARED) transform.passOnWarning(warning);
  };
  // Not the error that ends the run, which the caller hears once it ends the caller's own run.
  return withoutUndefined<TransformListener>({
    trace,
    message:
      listener.message === undefined || !booleanOption(options, 'enable-messages', true)
        ? undefined
        : (message) => callListener(() => listener.message?.(message)),
    warning: listener.warning === undefined ? undefined : passOnWarning,
  });
}

/** `fn:transform`'s implementation, with the compiler it compiles stylesheets by. */
function createTransformImplementation(
  compile: TransformCompiler,
  { baseURI }: EvaluationContext
): (args: readonly XdmValue[], context: CallContext) => Awaitable<XdmValue> {
  return ([argument = EMPTY_SEQUENCE], context) => {
    const options = argument.at(0) as XdmMap;
    const { resources } = context.environment;
    const { isAsync } = resources;
    const version = option(options, 'xslt-version')?.at(0) as XdmAtomicValue | undefined;
    if (version !== undefined && Number(version.value) > XSLT_VERSION)
      dynamicError('FOXT0001', `No XSLT processor runs version ${String(version.value)}`);
    checkOptions(options);
    checkRequestedProperties(options);
    const deliveryFormat = textOption(options, 'delivery-format');
    if (deliveryFormat !== undefined && !isDeliveryFormat(deliveryFormat))
      failInvalidOptions(`"${deliveryFormat}" is not a delivery format`);
    const [invocation, transformOptions] = readTransformOptions(options, context, baseURI);
    const staticParameters = staticParametersOption(options);
    const enableAssertions = booleanOption(options, 'enable-assertions', false);
    const compilerOptions = withoutUndefined<XsltCompilerOptions>({
      resources: resources.options,
      staticParameters,
      enableAssertions,
    });
    const outputChanges = readOutputChanges(options);
    const postProcess = option(options, 'post-process')?.at(0) as XdmFunction | undefined;
    const reference = readStylesheetReference(options, baseURI);
    const compileStylesheet = () =>
      after(sourceOf(reference, context), (source) => compile(source, compilerOptions, isAsync));
    const cacheKey = compileCacheKey(options, reference, enableAssertions, staticParameters);
    const compiled =
      cacheKey === undefined
        ? compileStylesheet()
        : resources
            .computeIfAbsent(
              STYLESHEET_CACHE,
              () => new LruCache<string, Awaitable<XsltExecutable>>(STYLESHEET_CACHE_CAPACITY)
            )
            .computeIfAbsent(cacheKey, compileStylesheet);
    const delivered = after(compiled, (executable) => {
      return executable.withOutput(outputChanges).deliver(invocation, deliveryFormat, transformOptions, isAsync);
    });
    return after(delivered, (results: DeliveredResults) => {
      const processed = mapIndexes(results.length, (index) => {
        const [key, value] = results[index] as DeliveredResults[number];
        return postProcess === undefined ? value : callFunction(postProcess, [stringResult(key), value]);
      });
      return after(
        processed,
        (values) =>
          new SingletonSequence(
            XdmMap.of(results.map(([key], index) => [XdmAtomicValue.string(key), values[index] as XdmValue]))
          )
      );
    });
  };
}

/** `fn:transform` (F&O 3.1 §16.3.2), compiling and running a stylesheet with the compiler given. */
export function createTransformFunction(compile: TransformCompiler): FunctionDefinition {
  const definition = definePreparedFunction('fn:transform($options as map(*)) as map(*)', (evaluationContext) =>
    createTransformImplementation(compile, evaluationContext)
  );
  return asynchronous(definition);
}
