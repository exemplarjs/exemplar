/** The public API the full and lean entry points share, all but their `XPathCompiler`. */
export { InvalidArgumentError } from '@exemplarjs/xml';
export { type Converter, type Converters, itemsToJS } from './converters.ts';
export type { DecimalFormatProperties } from './decimal-formats.ts';
export type {
  CollectionMember,
  CollectionResolution,
  CollectionResolver,
  EvaluationListener,
  EvaluationOptions,
  ResourceOptions,
  TemporalOptions,
  TraceMessage,
} from './evaluation-options.ts';
export type { EvaluationArguments, JSValueOf, VariableDeclarations, VariableValues } from './variable-types.ts';
export type { CompileOptions, XPathCompilerOptions } from './xpath-compiler-base.ts';
export {
  ExemplarErrorCode,
  type TextLocation,
  type TextPosition,
  type TextSpan,
  XPathErrorCode,
  XPathException,
} from './xpath-exception.ts';
export { XPathExecutable } from './xpath-executable.ts';
export type { FunctionGroup } from '@/functions/function-group';
export { collectionMap } from '@/resolvers/collection-map';
export { PromiseNotAwaitedError } from '@/runtime/resources';
