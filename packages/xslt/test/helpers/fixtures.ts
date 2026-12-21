import { test as baseTest } from 'vitest';
import type { StreamWriter } from '@exemplarjs/writer';
import type { XdmItem, XdmNode, XdmValue } from '@exemplarjs/xdm';
import type { Source } from '@exemplarjs/xml';
import {
  type TransformOptions,
  XsltCompiler,
  type XsltCompilerOptions,
  type XsltExecutable,
  type XsltPackage,
} from '@/index';
import { DEFAULT_EXECUTION_MODE, type ExecutionMode } from './execution-modes.ts';
import { codeOfAsync, PAUSE, parse, stylesheet, PAUSE_DECLARATIONS } from './transform.ts';

/**
 * The compiler and executable methods of one execution mode: the synchronous ones in sync mode, else their
 * asynchronous forms. Each gives a promise either way, so that a test is written once for every mode.
 */
export interface XsltApi {
  /** Whether the asynchronous methods are called. */
  readonly isAsync: boolean;
  /** Whether resolvers and external functions answer with promises, as in `async with promises`. */
  readonly returnsPromises: boolean;
  /** A value as a resolver or external function returns it in this mode: a promise of it in `async with promises`. */
  toCallbackResult<Value>(value: Value): Value | Promise<Value>;
  compile(compiler: XsltCompiler, source: Source): Promise<XsltExecutable>;
  compilePackage(compiler: XsltCompiler, source: Source): Promise<XsltPackage>;
  transform(executable: XsltExecutable, source?: XdmNode | null, options?: TransformOptions): Promise<string>;
  transformToDocument(
    executable: XsltExecutable,
    source?: XdmNode | null,
    options?: TransformOptions
  ): Promise<XdmNode>;
  transformToWriter(
    executable: XsltExecutable,
    writer: StreamWriter,
    source?: XdmNode | null,
    options?: TransformOptions
  ): Promise<void>;
  applyTemplates(
    executable: XsltExecutable,
    selection: Iterable<XdmItem>,
    options?: TransformOptions
  ): Promise<XdmValue>;
  callTemplate(executable: XsltExecutable, name?: string, options?: TransformOptions): Promise<XdmValue>;
  callFunction(
    executable: XsltExecutable,
    name: string,
    args?: readonly unknown[],
    options?: TransformOptions
  ): Promise<XdmValue>;
}

/** The API of one mode. */
function apiFor(mode: ExecutionMode): XsltApi {
  const isAsync = mode !== 'sync';
  const returnsPromises = mode === 'async with promises';
  return {
    isAsync,
    returnsPromises,
    toCallbackResult: (value) => (returnsPromises ? Promise.resolve(value) : value),
    compile: async (compiler, source) => (isAsync ? compiler.compileAsync(source) : compiler.compile(source)),
    compilePackage: async (compiler, source) =>
      isAsync ? compiler.compilePackageAsync(source) : compiler.compilePackage(source),
    transform: async (executable, source, options) =>
      isAsync ? executable.transformAsync(source, options) : executable.transform(source, options),
    transformToDocument: async (executable, source, options) =>
      isAsync ? executable.transformToDocumentAsync(source, options) : executable.transformToDocument(source, options),
    transformToWriter: async (executable, writer, source, options) =>
      isAsync
        ? executable.transformToWriterAsync(writer, source, options)
        : executable.transformToWriter(writer, source, options),
    applyTemplates: async (executable, selection, options) =>
      isAsync ? executable.applyTemplatesAsync(selection, options) : executable.applyTemplates(selection, options),
    callTemplate: async (executable, name, options) =>
      isAsync ? executable.callTemplateAsync(name, options) : executable.callTemplate(name, options),
    callFunction: async (executable, name, args, options) =>
      isAsync ? executable.callFunctionAsync(name, args, options) : executable.callFunction(name, args, options),
  };
}

/**
 * Runs a stylesheet's declarations in one mode: compiles them with a `w:wait` function and the compiler options given,
 * transforms the source with the options given, and gives the serialized result. `codeOf` gives the code of the error
 * compiling or running raises.
 */
export interface Runner {
  (
    declarations: string,
    source?: string,
    options?: TransformOptions,
    compilerOptions?: XsltCompilerOptions
  ): Promise<string>;
  /** The code of the error compiling or running raises; undefined when neither raises one. */
  codeOf(
    declarations: string,
    source?: string,
    options?: TransformOptions,
    compilerOptions?: XsltCompilerOptions
  ): Promise<unknown>;
}

/** A runner for the API of one mode. */
function runnerFor(api: XsltApi): Runner {
  const pause = () => api.toCallbackResult(undefined);
  const run = async (
    declarations: string,
    source = '<doc/>',
    options: TransformOptions = {},
    compilerOptions: XsltCompilerOptions = {}
  ): Promise<string> => {
    const compiler = new XsltCompiler(compilerOptions);
    const executable = await api.compile(compiler, stylesheet(PAUSE_DECLARATIONS + declarations));
    const externalFunctions = { ...options.externalFunctions, [PAUSE]: pause };
    return api.transform(executable, parse(source), { ...options, externalFunctions });
  };
  const codeOf = (...args: Parameters<typeof run>): Promise<unknown> => codeOfAsync(() => run(...args));
  return Object.assign(run, { codeOf });
}

/**
 * Resource options whose resolver gives the documents of the texts given by URI, and nothing for any other URI,
 * answering as the mode of the API does. With a base, a text is named by its URI relative to the base.
 */
export function createDocumentResources(
  api: XsltApi,
  texts: Readonly<Record<string, string>>,
  base?: string
): NonNullable<TransformOptions['resources']> {
  return {
    uriResolver: {
      resolve: (href: string, from?: string) => {
        const uri = base === undefined ? href : new URL(href, from ?? base).href;
        const text = texts[base !== undefined && uri.startsWith(base) ? uri.slice(base.length) : uri];
        return api.toCallbackResult(text === undefined ? undefined : { text, systemId: uri });
      },
    },
  };
}

/** Vitest's `test` with the execution mode its project provides, sync by default, and the API and a `run` for that mode. */
export const test = baseTest
  .extend('executionMode', { injected: true, scope: 'worker' }, DEFAULT_EXECUTION_MODE)
  .extend('api', { scope: 'file' }, ({ executionMode }) => apiFor(executionMode))
  .extend('run', { scope: 'file' }, ({ api }) => runnerFor(api));
